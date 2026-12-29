// The summary of the raw calls and the page that shows it. Every number on the page comes from the raw lines.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export function readRaw(dir) {
  return readdirSync(dir).filter((name) => /^raw-.*\.jsonl$/.test(name)).toSorted()
    .flatMap((name) => readFileSync(path.join(dir, name), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
}

const sum = (values) => values.reduce((total, value) => total + value, 0);
const spread = (values) => {
  if (!values.length) {
    return null;
  }
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { median, min: sorted[0], max: sorted.at(-1) };
};

const measured = (line) => line.status === 200 && !line.error && line.usage?.prompt_tokens > 0;

function figures(calls) {
  const detail = (name) => sum(calls.map((line) => line.usage.prompt_tokens_details?.[name] ?? 0));
  return {
    calls: calls.length,
    inputTokens: sum(calls.map((line) => line.usage.prompt_tokens)),
    cachedTokens: detail('cached_tokens'),
    cacheWriteTokens: detail('cache_write_tokens'),
    inputCost: sum(calls.map((line) => line.inputCost)),
    outputCost: sum(calls.map((line) => line.usage.cost - line.inputCost)),
    firstTokenMs: spread(calls.map((line) => line.firstTokenMs).filter((value) => value !== null))?.median ?? null,
  };
}

// The first `length` questions of one chat in both arms, or null when a call of either arm is missing or was not
// measured, since a sum with a hole in it would favour one arm.
function pairOf(lines, length, onArm) {
  const upTo = (arm) => lines.filter((line) => line.arm === arm && line.question <= length && !line.retried);
  const [off, on] = [upTo('off'), upTo(onArm)];
  const finished = off.findLast((line) => line.question === length)?.finishReason === 'stop';
  if (!finished || off.length !== on.length || ![...off, ...on].every(measured)) {
    return null;
  }
  const [offFigures, onFigures] = [figures(off), figures(on)];
  const answers = offFigures.outputCost;
  return {
    off: offFigures, on: onFigures,
    inputSaving: 1 - onFigures.inputCost / offFigures.inputCost,
    // The replay writes short answers, so the answers of the live arm count in both.
    billSaving: 1 - (onFigures.inputCost + answers) / (offFigures.inputCost + answers),
  };
}

const repeatsOf = (lines) => Object.values(Object.groupBy(lines, (line) => `${line.run} ${line.repeat}`));

function rowOf(repeats, length, onArm) {
  const pairs = repeats.map((lines) => pairOf(lines, length, onArm)).filter(Boolean);
  const across = (read) => spread(pairs.map(read));
  const arm = (name) => Object.fromEntries(['calls', 'inputTokens', 'cachedTokens', 'cacheWriteTokens', 'inputCost',
    'firstTokenMs'].map((field) => [field, across((pair) => pair[name][field])]));
  return {
    questions: length, repeats: pairs.length, off: arm('off'), on: arm('on'),
    inputSaving: across((pair) => pair.inputSaving), billSaving: across((pair) => pair.billSaving),
  };
}

export function summarize(lines, { lengths, commit }) {
  const used = lines.filter((line) => line.aiconnectCommit === commit);
  const core = repeatsOf(used.filter((line) => ['off', 'on', 'expired'].includes(line.arm)));
  const expired = core.filter((group) => group.some((line) => line.arm === 'expired'));
  const chat = (arm) => used.filter((line) => line.arm === arm);
  const liveOn = chat('live-on').filter(measured);
  const auto = chat('auto-on').filter((line) => line.answeredBy);
  const isClaude = (line) => /^~?anthropic\//.test(line.answeredBy ?? '');
  return {
    aiconnectCommit: commit,
    date: (used.at(-1)?.at ?? new Date().toISOString()).slice(0, 10),
    model: used.find((line) => line.arm === 'off')?.model ?? null,
    calls: used.length,
    failedCalls: used.filter((line) => line.status !== 200 || line.error).length,
    unmeasuredCalls: used.filter((line) => line.status === 200 && !line.error && !measured(line)).length,
    spent: sum(used.map((line) => line.usage?.cost ?? 0)),
    claudeProviders: Object.fromEntries(Object.entries(Object.groupBy(used.filter(isClaude), (line) => line.provider))
      .map(([name, calls]) => [name, calls.length])),
    rows: lengths.map((length) => rowOf(core, length, 'on')),
    expired: expired.length ? rowOf(expired, 3, 'expired') : null,
    liveOn: liveOn.length ? { ...figures(liveOn), questions: Math.max(...liveOn.map((line) => line.question)) } : null,
    auto: auto.length ? {
      chats: repeatsOf(auto).length, calls: auto.length, claudeCalls: auto.filter(isClaude).length,
      picks: Object.fromEntries(Object.entries(Object.groupBy(auto, (line) => line.answeredBy))
        .map(([name, calls]) => [name, calls.length])),
    } : null,
  };
}

const whole = (value) => Math.round(value).toLocaleString('en-US');
const usd = (value) => `$${value.toFixed(4)}`;
const percent = (value) => `${(value * 100).toFixed(1)}%`;
const shown = (value, write) => {
  if (!value) {
    return 'none';
  }
  return value.min === value.max ? write(value.median)
    : `${write(value.median)} (${write(value.min)} to ${write(value.max)})`;
};

function table(rows) {
  return [
    '| Questions | Repeats | Input tokens | Read from cache | Written to cache | Input cost, off | Input cost, on'
      + ' | Input saving | Whole bill saving | First token, off / on |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map(({ questions, repeats, off, on, inputSaving, billSaving }) => `| ${[
      questions, repeats, shown(off.inputTokens, whole), shown(on.cachedTokens, whole),
      shown(on.cacheWriteTokens, whole), shown(off.inputCost, usd), shown(on.inputCost, usd),
      shown(inputSaving, percent), shown(billSaving, percent),
      `${off.firstTokenMs ? whole(off.firstTokenMs.median) : '-'} / ${on.firstTokenMs
        ? whole(on.firstTokenMs.median) : '-'} ms`,
    ].join(' | ')} |`),
  ];
}

export function resultsPage(summary) {
  const single = summary.rows.find(({ questions }) => questions === 1);
  const providers = Object.entries(summary.claudeProviders).map(([name, calls]) => `${name} (${calls} calls)`);
  return `${[
    '# Prompt caching on Claude in AI Connect chats',
    '',
    `Model \`${summary.model}\` through OpenRouter, ${summary.date}. AI Connect commit \`${summary.aiconnectCommit}\`.`
      + ` ${summary.calls} calls, ${usd(summary.spent)} spent.`,
    '',
    'Each cell is the median of the repeats, with the range in brackets. "Off" is the SDK as it is today.',
    '',
    ...table(summary.rows),
    '',
    'The whole bill counts the answers too, which caching does not make cheaper.',
    '',
    ...(summary.liveOn ? [
      '## Claude live with caching on', '',
      `A chat of ${summary.liveOn.questions} questions, start to end: ${whole(summary.liveOn.inputTokens)} input`
        + ` tokens, ${whole(summary.liveOn.cachedTokens)} of them read from the cache,`
        + ` ${usd(summary.liveOn.inputCost)} of input.`,
      '',
    ] : []),
    '## Where caching loses on Claude', '',
    `- One question: the input saving is ${shown(single?.inputSaving, percent)}. Below zero means caching cost more.`,
    ...(summary.expired ? [
      `- A gap of 6 minutes before question 3: the input saving over 3 questions is ${
        shown(summary.expired.inputSaving, percent)}, since the cache lives 5 minutes and is written again.`,
    ] : ['- The expired cache has not been measured yet.']),
    '',
    ...(summary.auto ? [
      '## openrouter/auto', '',
      `Claude answered ${summary.auto.claudeCalls} of ${summary.auto.calls} calls in ${summary.auto.chats} chats of 5`
        + ' questions with tools. The models it picked:', '',
      ...Object.entries(summary.auto.picks).map(([name, calls]) => `- \`${name}\`: ${calls}`),
      '',
    ] : []),
    '## Limits', '',
    '- One Claude model, one workload (a docs assistant with two tools), small samples.',
    '- The chats of 1, 3 and 5 questions are the first questions of the same chat of 10, not separate chats.',
    '- The ON arm plays the requests of the OFF arm again with short answers. Its input cost is real, its answers are'
      + ' not used.',
    `- Providers that answered the Claude calls: ${providers.join(', ') || 'none yet'}. Others were not tested.`,
    `- Failed calls: ${summary.failedCalls}. Calls that answered but reported no tokens: ${summary.unmeasuredCalls}.`
      + ' A chat length with such a call is left out for that repeat.',
  ].join('\n')}\n`;
}

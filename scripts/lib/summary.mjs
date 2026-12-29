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

const inputOf = ({ claudeUsage: usage }) => usage.input_tokens
  + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
const measured = (line) => line.status === 200 && !line.error && Boolean(line.claudeUsage) && inputOf(line) > 0;

export const spentIn = (lines) => sum(lines.map((line) => line.cost ?? 0));

function figures(calls) {
  return {
    calls: calls.length,
    inputTokens: sum(calls.map(inputOf)),
    cachedTokens: sum(calls.map((line) => line.claudeUsage.cache_read_input_tokens ?? 0)),
    cacheWriteTokens: sum(calls.map((line) => line.claudeUsage.cache_creation_input_tokens ?? 0)),
    inputCost: sum(calls.map((line) => line.inputCost)),
    outputCost: sum(calls.map((line) => line.cost - line.inputCost)),
  };
}

// The first `length` questions of one chat in both arms, or null when a call of either arm is missing or was not
// measured, since a sum with a hole in it would favour one arm.
function pairOf(lines, length, onArm) {
  const upTo = (arm) => lines.filter((line) => line.arm === arm && line.question <= length && !line.retried);
  const [off, on] = [upTo('off'), upTo(onArm)];
  // An answer cut at the token limit still ends its question: its input was sent and billed in full.
  const last = off.findLast((line) => line.question === length)?.finishReason;
  const finished = Boolean(last) && last !== 'toolCalls';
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
  const arm = (name) => Object.fromEntries(['calls', 'inputTokens', 'cachedTokens', 'cacheWriteTokens', 'inputCost']
    .map((field) => [field, across((pair) => pair[name][field])]));
  return {
    questions: length, repeats: pairs.length, off: arm('off'), on: arm('on'),
    inputSaving: across((pair) => pair.inputSaving), billSaving: across((pair) => pair.billSaving),
  };
}

// One question at a time for the first repeat, for the race page and its chart.
function questionsOf(lines) {
  return [...new Set(lines.map(({ question }) => question))].map((question) => {
    const arm = (name) => figures(lines.filter((line) => line.arm === name && line.question === question && !line.retried));
    return { question, off: arm('off'), on: arm('on') };
  });
}

export function summarize(lines, { lengths, commit }) {
  const used = lines.filter((line) => line.aiconnectCommit === commit);
  const core = repeatsOf(used.filter((line) => ['off', 'on', 'expired'].includes(line.arm)));
  const expired = core.filter((group) => group.some((line) => line.arm === 'expired'));
  const liveOn = used.filter((line) => line.arm === 'live-on').filter(measured);
  // The race page plays the first 5 questions of the run whose saving is the median, so it shows the headline's number.
  const fives = core.map((group) => ({ group, pair: pairOf(group, 5, 'on') })).filter(({ pair }) => pair)
    .toSorted((a, b) => a.pair.inputSaving - b.pair.inputSaving);
  const recorded = fives[(fives.length - 1) >> 1]?.group.filter(({ arm, question }) => arm !== 'expired' && question <= 5);
  // The first call of each chat alone, as a chat that ends after one call.
  const firstCalls = core.map((group) => ['off', 'on'].map((arm) => group.find((line) => line.arm === arm && line.call === 1 && !line.retried)))
    .filter((pair) => pair.every((line) => line && measured(line)));
  return {
    aiconnectCommit: commit,
    firstCall: used[0]?.at ?? null,
    lastCall: used.at(-1)?.at ?? null,
    model: used[0]?.model ?? null,
    calls: used.length,
    failedCalls: used.filter((line) => line.status !== 200 || line.error).length,
    spent: spentIn(used),
    rows: lengths.map((length) => rowOf(core, length, 'on')).filter(({ repeats }) => repeats),
    oneCall: firstCalls.length ? {
      repeats: firstCalls.length, inputSaving: spread(firstCalls.map(([off, on]) => 1 - on.inputCost / off.inputCost)),
    } : null,
    expired: expired.length ? rowOf(expired, 3, 'expired') : null,
    liveOn: liveOn.length ? { ...figures(liveOn), questions: Math.max(...liveOn.map((line) => line.question)) } : null,
    recorded: recorded ? { run: recorded[0].run, questions: questionsOf(recorded) } : null,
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

const negated = ({ median, min, max }) => ({ median: -median, min: -max, max: -min });

function table(rows) {
  return [
    '| Questions | Repeats | Input tokens | Read from cache | Written to cache | Input cost, off | Input cost, on'
      + ' | Input saving | Whole bill saving |',
    '|---|---|---|---|---|---|---|---|---|',
    ...rows.map(({ questions, repeats, off, on, inputSaving, billSaving }) => `| ${[
      questions, repeats, shown(off.inputTokens, whole), shown(on.cachedTokens, whole),
      shown(on.cacheWriteTokens, whole), shown(off.inputCost, usd), shown(on.inputCost, usd),
      shown(inputSaving, percent), shown(billSaving, percent),
    ].join(' | ')} |`),
  ];
}

export function resultsPage(summary, sdk) {
  const { rows, expired, liveOn, oneCall } = summary;
  const single = rows.find(({ questions }) => questions === 1);
  const missing = [1, 3, 5, 10].filter((length) => !rows.some(({ questions }) => questions === length));
  return `${[
    '# Prompt caching on Claude in AI Connect chats',
    '',
    `\`${summary.model}\` on Claude's API directly, ${summary.firstCall?.slice(0, 10)} (UTC). AI Connect ${sdk.version} from npm,`
      + ` built from commit \`${sdk.commit}\`. ${summary.calls} calls, ${usd(summary.spent)} spent.`,
    '',
    'Each cell is the median of the repeats, with the range in brackets. "Off" sends no cache field, as the SDK does'
      + ' today for a visitor signed in with OpenRouter. "On" sends the same requests with the field.',
    '',
    ...table(rows),
    '',
    'The whole bill counts the answers too, which caching does not make cheaper.',
    ...(missing.length ? ['', `Not measured: chats of ${missing.join(' and ')} questions.`] : []),
    '',
    ...(liveOn ? [
      '## A live chat with caching on', '',
      `${liveOn.questions} questions through the SDK's loop, start to end, with the field in every call: ${whole(liveOn.inputTokens)}`
        + ` input tokens, ${whole(liveOn.cachedTokens)} read from the cache, ${usd(liveOn.inputCost)} of input.`,
      '',
    ] : []),
    '## Where caching loses', '',
    `- A chat that ends after one call: ${shown(oneCall && negated(oneCall.inputSaving), percent)} more input cost, measured on the`
      + ` first call of ${oneCall?.repeats ?? 0} chats. A cache write costs 1.25x the input price, and nothing reads it back.`,
    `- One question here takes several calls, so it already saves: ${shown(single?.inputSaving, percent)}.`,
    ...(expired ? [
      `- A gap of 6 minutes before question 3: the input saving over 3 questions is ${shown(expired.inputSaving, percent)}.`
        + ' The cache lives 5 minutes, so it is written again after the gap.',
    ] : ['- The expired cache was not measured.']),
    '- A prompt under 512 tokens is not cached at all on this model.',
    '',
    '## Limits', '',
    '- One model, one workload (a docs assistant with two tools over AI Connect\'s README), few runs.',
    '- Claude\'s API directly, not OpenRouter. The Gate 1 probe (`results/probe-2026-12-28.json`) shows separately that'
      + ' the field works through OpenRouter on Claude.',
    '- The shorter chats are the first questions of the longer ones, not separate chats.',
    '- The ON arm sends the requests of the OFF arm again, right after it, with answers cut at 16 tokens. Its input cost'
      + ' is real. Its answers are not used.',
    '- Both arms run at low effort, and Claude\'s thinking blocks are not sent back, so a real chat can carry more input.',
    `- Failed calls: ${summary.failedCalls}.`,
  ].join('\n')}\n`;
}

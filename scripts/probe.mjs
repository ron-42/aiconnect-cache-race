// Is it safe to send a top-level `cache_control` on every OpenRouter request? Each model gets the same prompt twice,
// with the field and without it. Prints an estimate, asks before it spends, and stops at the budget.
//
//   node scripts/probe.mjs --estimate          the estimate only, no key needed
//   node --env-file=.env scripts/probe.mjs     asks, then runs
//   ... --only MODEL --runs 10 --parallel 5     one model alone, several runs at a time
//   node scripts/probe.mjs --summarize FILE    works out the summary of a saved run again, no calls

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Budget, CACHE_FIELD, call, inputCost, livePrices } from './lib/openrouter.mjs';
import { pinnedCheckout } from './lib/pinned.mjs';

export const AUTO = 'openrouter/auto';
const RESULTS = path.resolve(import.meta.dirname, '../results');
const MAX_TOKENS = 32;
const DOC_CHARACTERS = 18_000;
// Characters per token: a usual value for the estimate, and a low one for the most a call can cost.
const USUAL_DENSITY = 3.6;
const LOW_DENSITY = 2.8;
// A provider needs a moment after the first answer before its cache can be read.
const PAIR_GAP_MS = 4000;
// More than this over the other arm counts as more expensive.
const TOLERANCE = 0.02;

// Models that cache on their own hit or miss by chance, so they get 3 runs. Claude caches only when asked: 1 run.
export const TARGETS = [
  { model: 'anthropic/claude-sonnet-5.6', runs: 1 },
  { model: '~anthropic/claude-sonnet-latest', runs: 1 },
  { model: 'openai/gpt-6.1-terra', runs: 3 },
  { model: 'google/gemini-3.8-flash', runs: 3 },
  { model: 'deepseek/deepseek-v4.1-flash', runs: 3 },
  // Alibaba is the only other provider whose docs ask for `cache_control`, so the field may start paid cache writes.
  { model: 'qwen/qwen3.8-flash', runs: 3 },
  { model: AUTO, runs: 5 },
];

// One per run and the same in both arms. They differ in kind and difficulty, since the Auto Router reads the question.
const QUESTIONS = [
  'What does this project do? Answer in one sentence.',
  'Which install command does the text give?',
  'Write a TypeScript function that checks the options the text describes, and explain its edge cases.',
  'Compare two ways to connect that the text describes, and say which one suits a shop with no backend.',
  'Translate the first paragraph into French.',
];

const isClaude = (model) => /^~?anthropic\//.test(model ?? '');
const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const sum = (values) => values.reduce((total, value) => total + value, 0);

export function messagesFor(doc, run, nonce) {
  return [
    // The nonce comes first, so no other run or arm shares a prefix with this one.
    { role: 'system', content: `Run ${nonce}. Answer questions about this text only.\n\n${doc}` },
    { role: 'user', content: QUESTIONS[run % QUESTIONS.length] },
  ];
}

// The Auto Router has no price of its own. It is taken as a Claude Sonnet for the usual case, and as the dearest of
// the live `~author/family-latest` models for the most a call can cost.
export function pricesFor(model, prices) {
  if (model !== AUTO) {
    const price = prices.get(model);
    if (!price) {
      throw new Error(`${model} is not in the live model list`);
    }
    return { usual: price, most: price };
  }
  const latest = [...prices].filter(([id]) => /^~[^:]+-latest$/.test(id)).map(([, price]) => price);
  return { usual: prices.get(TARGETS[0].model), most: latest.toSorted((a, b) => b.input - a.input)[0] };
}

const mostPerCall = (price, characters) => (
  (characters / LOW_DENSITY) * Math.max(price.input, price.cacheWrite) + MAX_TOKENS * price.output
);

export function estimate(targets, prices, characters) {
  const tokens = characters / USUAL_DENSITY;
  const rows = targets.map(({ model, runs }) => {
    const { usual, most } = pricesFor(model, prices);
    const off = 2 * tokens * usual.input;
    const on = tokens * (Math.max(usual.input, usual.cacheWrite) + usual.cacheRead);
    return {
      model, calls: runs * 4,
      usual: runs * (off + on + 4 * MAX_TOKENS * usual.output),
      most: runs * 4 * mostPerCall(most, characters),
    };
  });
  return { rows, usual: sum(rows.map((row) => row.usual)), most: sum(rows.map((row) => row.most)) };
}

// A provider can answer in full and report no tokens at all. Such a call is accepted but not measured, never free.
const measured = (item) => item.status === 200 && !item.error && item.usage?.prompt_tokens > 0;

function perCall(calls, model, arm) {
  return calls.filter((item) => item.model === model && item.arm === arm && item.final);
}

function armFigures(calls) {
  const answered = calls.filter(measured);
  const pairs = Object.values(Object.groupBy(answered, (item) => item.run)).filter((pair) => pair.length === 2);
  const tokens = (name) => sum(answered.map((item) => item.usage.prompt_tokens_details?.[name] ?? 0));
  return {
    calls: calls.length,
    accepted: calls.filter((item) => item.status === 200 && !item.error).length,
    measured: answered.length,
    statuses: [...new Set(calls.map((item) => item.status))],
    promptTokens: sum(answered.map((item) => item.usage.prompt_tokens ?? 0)),
    cachedTokens: tokens('cached_tokens'),
    cacheWriteTokens: tokens('cache_write_tokens'),
    totalInputCost: sum(answered.map((item) => item.inputCost)),
    pairInputCosts: pairs.map((pair) => sum(pair.map((item) => item.inputCost))),
    providers: [...new Set(answered.map((item) => item.provider))],
    answeredBy: [...new Set(answered.map((item) => item.answeredBy))],
  };
}

function verdictOf(off, on) {
  if (on.accepted < on.calls || off.accepted < off.calls) {
    return off.accepted === off.calls ? 'fails with the field' : 'not comparable: calls failed without the field';
  }
  if (new Set([...off.providers, ...on.providers]).size > 1) {
    return 'not comparable: several providers answered, each at its own price';
  }
  if (!off.pairInputCosts.length || !on.pairInputCosts.length) {
    return 'not comparable: no measured pair';
  }
  // The median hides a cache miss that happens in fewer than half of the pairs, so the mean goes beside it.
  const mean = (values) => sum(values) / values.length;
  const change = median(on.pairInputCosts) / median(off.pairInputCosts) - 1;
  const meanChange = mean(on.pairInputCosts) / mean(off.pairInputCosts) - 1;
  return { change, meanChange, costlier: Math.max(change, meanChange) > TOLERANCE };
}

// Another model or provider has another price, so input cost per million tokens is compared only between calls that
// the same model answered through the same provider, at the same place in the pair.
function sameSourceGroups(calls) {
  const answered = calls.filter((item) => item.final && measured(item));
  const groups = Object.groupBy(answered, (item) => `${item.answeredBy} via ${item.provider}, call ${item.position}`);
  return Object.entries(groups).flatMap(([source, items]) => {
    const rates = (arm) => items.filter((item) => item.arm === arm)
      .map((item) => Number((item.inputCost / item.usage.prompt_tokens * 1e6).toFixed(4)));
    const [off, on] = [rates('off'), rates('on')];
    return off.length && on.length ? [{ source, off, on, change: median(on) / median(off) - 1 }] : [];
  });
}

export function summarize(calls, targets) {
  const models = targets.map(({ model }) => {
    const off = armFigures(perCall(calls, model, 'off'));
    const on = armFigures(perCall(calls, model, 'on'));
    return { model, off, on, verdict: model === AUTO ? null : verdictOf(off, on) };
  });
  const auto = calls.filter((item) => item.model === AUTO && item.final && item.answeredBy);
  return {
    models,
    auto: {
      answered: auto.length,
      byClaude: auto.filter((item) => isClaude(item.answeredBy)).length,
      picks: Object.fromEntries(Object.entries(Object.groupBy(auto, (item) => item.answeredBy))
        .map(([name, items]) => [name, items.length])),
    },
    sameSource: sameSourceGroups(calls),
  };
}

const RETRIED = (record) => record.status === null || record.status === 429 || record.status >= 500;

export async function runProbe({
  targets, prices, doc, requestBody, key, budget, fetchImpl, gapMs = PAIR_GAP_MS, parallel = 1,
  onCall = () => undefined,
}) {
  const calls = [];
  const skipped = [];
  // A model that once cost more than its reserve, as the Auto Router can, reserves that much more from then on.
  const overrun = new Map();
  // An account out of credit refuses every call the same way, so the first refusal ends the run.
  let outOfCredit = false;
  const ask = async (slot, body, expected) => {
    if (outOfCredit) {
      skipped.push({ ...slot, reason: 'the OpenRouter account has no credit left' });
      return false;
    }
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const most = expected * (overrun.get(slot.model) ?? 1);
      if (!budget.reserve(most)) {
        skipped.push({ ...slot, reason: 'budget' });
        return false;
      }
      const record = await call({ body, key, fetchImpl });
      // An answer with no usage may still be billed, so it counts at the most it can cost.
      const cost = record.usage?.cost ?? (record.status === 200 || record.status === null ? most : 0);
      budget.settle(most, cost);
      overrun.set(slot.model, Math.max(overrun.get(slot.model) ?? 1, cost / expected));
      const retry = attempt === 1 && RETRIED(record);
      outOfCredit ||= record.status === 402;
      const price = prices.get(record.answeredBy) ?? prices.get(slot.model);
      calls.push({ ...slot, attempt, final: !retry, ...record, inputCost: inputCost(record.usage, price) });
      onCall(calls);
      if (!retry) {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, gapMs));
    }
    return true;
  };
  const pair = async (model, run, arm) => {
    const messages = messagesFor(doc, run, randomUUID());
    const body = {
      ...requestBody(model, { messages, options: { maxTokens: MAX_TOKENS } }),
      ...(arm === 'on' ? CACHE_FIELD : {}),
    };
    const most = mostPerCall(pricesFor(model, prices).most, JSON.stringify(messages).length);
    for (const position of [1, 2]) {
      if (position === 2) {
        await new Promise((resolve) => setTimeout(resolve, gapMs));
      }
      if (!await ask({ model, run, arm, position }, body, most)) {
        return;
      }
    }
  };
  // Every model runs at once, `parallel` runs of it at a time. Both arms of a run go out together, and the arm that
  // starts alternates.
  await Promise.all(targets.map(async ({ model, runs }) => {
    for (let first = 0; first < runs; first += parallel) {
      const batch = Array.from({ length: Math.min(parallel, runs - first) }, (_, index) => first + index);
      await Promise.all(batch.flatMap((run) => (
        (run % 2 ? ['on', 'off'] : ['off', 'on']).map((arm) => pair(model, run, arm))
      )));
    }
  }));
  return { calls, skipped };
}

function freshFile(date) {
  mkdirSync(RESULTS, { recursive: true });
  for (let count = 1; ; count += 1) {
    const file = path.join(RESULTS, `probe-${date}${count > 1 ? `-${count}` : ''}.json`);
    if (!existsSync(file)) {
      return file;
    }
  }
}

const usd = (value) => `$${value.toFixed(4)}`;

async function confirmed(yes) {
  if (yes) {
    return true;
  }
  if (!process.stdin.isTTY) {
    return false;
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question('Spend this? Type yes: ');
  prompt.close();
  return answer.trim() === 'yes';
}

function report(summary) {
  console.table(summary.models.map(({ model, off, on, verdict }) => ({
    model, 'accepted off/on': `${off.accepted}/${off.calls} ${on.accepted}/${on.calls}`,
    'measured off/on': `${off.measured} ${on.measured}`,
    'cached off/on': `${off.cachedTokens} ${on.cachedTokens}`,
    'written off/on': `${off.cacheWriteTokens} ${on.cacheWriteTokens}`,
    'input cost, median and mean': typeof verdict?.change === 'number'
      ? `${(verdict.change * 100).toFixed(1)}% ${(verdict.meanChange * 100).toFixed(1)}%`
      : verdict ?? 'see same source',
  })));
  console.log('Auto Router picks:', summary.auto.picks, `Claude ${summary.auto.byClaude}/${summary.auto.answered}`);
  console.log('Input cost in USD per million tokens, same model, provider and place in the pair:');
  console.table(summary.sameSource);
}

async function main() {
  const { values } = parseArgs({ options: {
    estimate: { type: 'boolean', default: false }, yes: { type: 'boolean', default: false },
    budget: { type: 'string', default: '5' }, summarize: { type: 'string' },
    only: { type: 'string' }, runs: { type: 'string' }, parallel: { type: 'string', default: '1' },
  } });
  const targets = TARGETS.filter(({ model }) => !values.only || model === values.only)
    .map((target) => ({ ...target, runs: Number(values.runs ?? target.runs) }));
  const parallel = Number(values.parallel);
  if (!targets.length || ![parallel, ...targets.map(({ runs }) => runs)].every((count) => count >= 1)) {
    throw new Error('--only takes a model of the list, and --runs and --parallel a number from 1');
  }
  if (values.summarize) {
    const saved = JSON.parse(readFileSync(values.summarize, 'utf8'));
    const summary = summarize(saved.calls, TARGETS);
    const { calls, ...rest } = saved;
    writeFileSync(values.summarize, `${JSON.stringify({
      ...rest, summary, summarizedAt: new Date().toISOString(), calls,
    }, null, 2)}\n`);
    report(summary);
    return;
  }
  const limit = Number(values.budget);
  if (!(limit > 0)) {
    throw new Error('--budget takes a number of USD above 0');
  }
  const { dir, commit } = pinnedCheckout();
  const prices = await livePrices();
  const doc = readFileSync(path.join(dir, 'README.md'), 'utf8').slice(0, DOC_CHARACTERS);
  const cost = estimate(targets, prices, JSON.stringify(messagesFor(doc, 2, randomUUID())).length);
  console.log(`AI Connect commit ${commit}`);
  console.table(cost.rows.map((row) => ({
    model: row.model, calls: row.calls, usual: usd(row.usual), most: usd(row.most),
  })));
  console.log(`Estimate ${usd(cost.usual)}, at most ${usd(cost.most)}. Stops at ${usd(limit)}.`);
  if (values.estimate) {
    return;
  }
  if (!await confirmed(values.yes)) {
    console.log('Not confirmed. Nothing was spent.');
    return;
  }
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    throw new Error('OPENROUTER_API_KEY is not set: run with node --env-file=.env');
  }
  const { requestBody } = await import(pathToFileURL(path.join(dir, 'packages/core/src/webAccounts/openAiWire.ts')));
  const budget = new Budget(limit);
  const startedAt = new Date().toISOString();
  const file = freshFile(startedAt.slice(0, 10));
  const save = (calls, rest = {}) => writeFileSync(file, `${JSON.stringify({
    aiconnectCommit: commit, startedAt, field: CACHE_FIELD, maxTokens: MAX_TOKENS, budget: limit,
    spent: budget.spent, estimate: cost,
    prices: Object.fromEntries(targets.map(({ model }) => [model, prices.get(model)])),
    ...rest, calls,
  }, null, 2)}\n`);
  // Saved after each call, so a run that stops in its middle keeps what it paid for.
  const { calls, skipped } = await runProbe({
    targets, prices, doc, requestBody, key, budget, parallel, onCall: (done) => save(done),
  });
  const summary = summarize(calls, targets);
  save(calls, { finishedAt: new Date().toISOString(), skipped, summary });
  report(summary);
  const reasons = [...new Set(skipped.map(({ reason }) => reason))].join(', ');
  console.log(`Spent ${usd(budget.spent)}. Skipped: ${skipped.length} ${reasons}. Saved ${file}`);
}

if (import.meta.main) {
  await main();
}

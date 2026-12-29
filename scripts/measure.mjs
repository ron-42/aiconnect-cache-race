// What prompt caching saves on Claude in a real AI Connect chat. The SDK's own loop, guard and session run a docs
// assistant without caching, and each request it sends is played again with caching on, so both arms carry the same
// input. Chats of 1, 3 and 5 questions are the first questions of the chat of 10.
//
//   node scripts/measure.mjs --estimate                      the estimate only, no key needed
//   node --env-file=.env scripts/measure.mjs                 one repeat, asks first
//   ... --repeats 2 --parts core,live,expiry,auto            more repeats and the other parts
//   node scripts/measure.mjs --summarize                     works out the summary again, no calls

import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { docsTools, instructionsFor, QUESTIONS, runChat } from '../shared/docsChat.mjs';
import {
  Budget, CACHE_FIELD, call, CHAT_URL, inputCost, livePrices, newRecord, readStream, redact,
} from './lib/openrouter.mjs';
import { pinnedCheckout } from './lib/pinned.mjs';
import { readRaw, resultsPage, summarize } from './lib/summary.mjs';
import { AUTO, pricesFor } from './probe.mjs';

export const MODEL = 'anthropic/claude-sonnet-5.6';
export const LENGTHS = [1, 3, 5, 10];
const RESULTS = path.resolve(import.meta.dirname, '../results');
const PARTS = ['core', 'live', 'expiry', 'auto'];
const LIVE_QUESTIONS = 5;
const EXPIRY_QUESTIONS = 3;
const AUTO_CHATS = 3;
const REPLAY_TOKENS = 16;
// The probe counted 7,163 Claude tokens in 18,133 characters.
const CHARACTERS_PER_TOKEN = 2.5;
const LONGEST_ANSWER = 2000;
const EXPIRY_GAP_MS = 6 * 60_000;

// The requests of a live chat as they happen, for the arms that play them again at the same pace.
export class Feed {
  items = [];
  ended = false;
  waiting = [];

  push(item) {
    this.items.push(item);
    this.wake();
  }

  end() {
    this.ended = true;
    this.wake();
  }

  wake() {
    this.waiting.splice(0).forEach((resolve) => resolve());
  }

  async* all() {
    for (let index = 0; ; index += 1) {
      while (index >= this.items.length) {
        if (this.ended) {
          return;
        }
        await new Promise((resolve) => this.waiting.push(resolve));
      }
      yield this.items[index];
    }
  }
}

// What the arms share: the money, the key, the network and the file each call is written to.
export class Bench {
  stopped = null;

  constructor({ key, prices, budget, fetchImpl = fetch, write }) {
    Object.assign(this, { key, prices, budget, fetchImpl, write });
  }

  most(body, answerTokens) {
    const price = pricesFor(body.model, this.prices).most;
    return (JSON.stringify(body).length / CHARACTERS_PER_TOKEN) * Math.max(price.input, price.cacheWrite)
      + answerTokens * price.output;
  }

  reserve(amount) {
    if (!this.stopped && !this.budget.reserve(amount)) {
      this.stopped = 'the budget is used up';
    }
    return !this.stopped;
  }

  settle(reserved, meta, record) {
    // A call with no usage may still be billed, so the budget counts it at the most it can cost.
    const unknown = record.status === 200 || record.status === null;
    this.budget.settle(reserved, record.usage?.cost ?? (unknown ? reserved : 0));
    if (record.status === 402) {
      this.stopped = 'the OpenRouter account has no credit left';
    }
    const price = this.prices.get(record.answeredBy) ?? this.prices.get(meta.model);
    this.write({ ...meta, ...record, inputCost: inputCost(record.usage, price) });
  }
}

const questionOf = (body) => body.messages.filter(({ role }) => role === 'user').length;

// The `fetch` the SDK's session calls. It adds the field in the ON arm only, and reads the usage from a copy of the
// stream, so the SDK gets the provider's bytes untouched.
export function recordingFetch(bench, meta, { field = false, feed } = {}) {
  let step = 0;
  const pending = [];
  const send = async (url, init) => {
    const original = JSON.parse(init.body);
    const body = field ? { ...original, ...CACHE_FIELD } : original;
    step += 1;
    const place = { ...meta, question: questionOf(body), call: step };
    const reserved = bench.most(body, LONGEST_ANSWER);
    if (!bench.reserve(reserved)) {
      throw new Error(`Stopped: ${bench.stopped}`);
    }
    const record = newRecord();
    const startedAt = performance.now();
    let response;
    try {
      response = await bench.fetchImpl(url, { ...init, body: JSON.stringify(body) });
    } catch (failure) {
      record.error = redact(failure.message);
      bench.settle(reserved, place, record);
      throw failure;
    }
    record.status = response.status;
    if (!response.ok) {
      const text = await response.text();
      record.error = redact(text);
      bench.settle(reserved, place, record);
      return new Response(text, { status: response.status, headers: response.headers });
    }
    feed?.push({ body: original, question: place.question, call: step });
    const [toSdk, toRecord] = response.body.tee();
    pending.push(readStream(toRecord, record, startedAt)
      .catch((failure) => {
        record.error = redact(failure.message);
      })
      .then(() => bench.settle(reserved, place, record)));
    return new Response(toSdk, { status: response.status, headers: response.headers });
  };
  return { send, settled: () => Promise.all(pending) };
}

async function liveChat(bench, sdk, { meta, field, feed, questions, readme }) {
  const nonce = randomUUID();
  const recorder = recordingFetch(bench, meta, { field, feed });
  const session = sdk.webSession({
    providerId: 'openrouter', providerName: 'OpenRouter', model: meta.model, endpoint: CHAT_URL,
    credential: async () => ({ account: 'openrouter', key: bench.key }), renew: async () => null,
    onRefused: () => undefined, fetch: recorder.send,
  });
  const chat = await runChat({ sdk, session, tools: docsTools(readme), nonce, questions });
  await recorder.settled();
  feed?.end();
  return { ...meta, field, nonce, ...chat };
}

// Plays the requests of a live chat again with caching on. Only the nonce, the field and the answer's limit change.
export async function replay(bench, feed, {
  meta, nonceOf, questions = Infinity, gapBefore, gapMs = 0, retryMs = 4000,
}) {
  const nonce = randomUUID();
  let last = 0;
  for await (const { body, question, call: step } of feed.all()) {
    if (question > questions) {
      return;
    }
    if (question === gapBefore && last < gapBefore) {
      await new Promise((resolve) => setTimeout(resolve, gapMs));
    }
    last = question;
    const text = JSON.stringify(body).replaceAll(nonceOf(body), nonce);
    const sent = { ...JSON.parse(text), max_tokens: REPLAY_TOKENS, ...CACHE_FIELD };
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const reserved = bench.most(sent, REPLAY_TOKENS);
      if (!bench.reserve(reserved)) {
        return;
      }
      const record = await call({ body: sent, key: bench.key, fetchImpl: bench.fetchImpl });
      const again = attempt === 1 && (record.status === null || record.status === 429 || record.status >= 500);
      bench.settle(reserved, { ...meta, question, call: step, ...(again ? { retried: true } : {}) }, record);
      if (!again) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
  }
}

const NONCE = /Session ([0-9a-f-]{36})\./;
export const nonceIn = (body) => NONCE.exec(body.messages[0].content)[1];

export async function runMeasure({
  bench, sdk, readme, runId, repeats, parts, questions = QUESTIONS, expiryGapMs = EXPIRY_GAP_MS,
}) {
  const chats = [];
  const base = { run: runId, model: MODEL };
  const jobs = [];
  if (parts.includes('core')) {
    for (let repeat = 1; repeat <= repeats; repeat += 1) {
      const feed = new Feed();
      const meta = { ...base, repeat };
      jobs.push(liveChat(bench, sdk, { meta: { ...meta, arm: 'off' }, field: false, feed, questions, readme }));
      jobs.push(replay(bench, feed, { meta: { ...meta, arm: 'on' }, nonceOf: nonceIn }));
      if (repeat === 1 && parts.includes('expiry')) {
        jobs.push(replay(bench, feed, {
          meta: { ...meta, arm: 'expired' }, nonceOf: nonceIn, questions: EXPIRY_QUESTIONS,
          gapBefore: EXPIRY_QUESTIONS, gapMs: expiryGapMs,
        }));
      }
    }
  }
  if (parts.includes('live')) {
    const meta = { ...base, repeat: 1, arm: 'live-on' };
    jobs.push(liveChat(bench, sdk, { meta, field: true, questions: questions.slice(0, LIVE_QUESTIONS), readme }));
  }
  if (parts.includes('auto')) {
    for (let repeat = 1; repeat <= AUTO_CHATS; repeat += 1) {
      const meta = { ...base, model: AUTO, repeat, arm: 'auto-on' };
      jobs.push(liveChat(bench, sdk, { meta, field: true, questions: questions.slice(0, LIVE_QUESTIONS), readme }));
    }
  }
  for (const chat of await Promise.all(jobs)) {
    if (chat) {
      chats.push(chat);
    }
  }
  return chats;
}

// Input and answer tokens of a chat whose questions each take `calls` model calls: a search, a page, the answer.
function shapeOf(count, { calls, base, search, page, answer }) {
  const growth = search + page + answer;
  let [sent, fresh] = [0, base];
  for (let question = 0; question < count; question += 1) {
    const before = base + question * growth;
    sent += calls * before + (calls - 1) * search + (calls - 2) * page;
    fresh += growth;
  }
  return { sent, fresh, answers: count * answer };
}

export function estimate({ prices, readme, repeats, parts }) {
  const pages = readme.split(/\n(?=#{1,4} )/).map((page) => Math.min(page.length, 8000));
  const usualPage = pages.reduce((total, size) => total + size * size, 0) / pages.reduce((a, b) => a + b, 0);
  const base = (instructionsFor(randomUUID()).length + 3500) / CHARACTERS_PER_TOKEN;
  const search = 2600 / CHARACTERS_PER_TOKEN;
  const sizes = {
    usual: { calls: 3, base, search, page: usualPage / CHARACTERS_PER_TOKEN, answer: 500 },
    most: { calls: 4, base, search, page: 8000 / CHARACTERS_PER_TOKEN, answer: 900 },
  };
  const cost = (count, field, size, price, answers = true) => {
    const { sent, fresh, answers: written } = shapeOf(count, sizes[size]);
    const input = field
      ? fresh * price.cacheWrite + Math.max(0, sent - fresh) * price.cacheRead : sent * price.input;
    return input + (answers ? written * price.output : 0);
  };
  const { usual: claude } = pricesFor(MODEL, prices);
  const auto = pricesFor(AUTO, prices);
  const both = (count, field, answers) => (size) => cost(count, field, size, claude, answers);
  const plan = [
    ['core', `${repeats} x 10 questions, caching off, live`, repeats, both(10, false)],
    ['core', `${repeats} x the same requests, caching on`, repeats, both(10, true, false)],
    ['live', '1 x 5 questions, caching on, live', 1, both(LIVE_QUESTIONS, true)],
    ['expiry', '1 x 3 questions with a 6 minute gap', 1, (size) => 2 * cost(3, true, size, claude, false)],
    ['auto', '3 x 5 questions on openrouter/auto', AUTO_CHATS,
      (size) => cost(LIVE_QUESTIONS, false, size, auto[size])],
  ];
  const rows = plan.filter(([part]) => parts.includes(part)).map(([, what, count, one]) => (
    { what, usual: count * one('usual'), most: count * one('most') }
  ));
  const total = (size) => rows.reduce((sum, row) => sum + row[size], 0);
  return { rows, usual: total('usual'), most: total('most') };
}

const usd = (value) => `$${value.toFixed(3)}`;

export async function loadSdk(dir) {
  const load = (file) => import(pathToFileURL(path.join(dir, 'packages/core/src', file)));
  const [{ runConversation }, { createChatGuard }, { webSession }] = await Promise.all([
    load('toolLoop.ts'), load('guards/index.ts'), load('webAccounts/openAiCompatibleSession.ts'),
  ]);
  return { runConversation, createChatGuard, webSession };
}

function saveSummary(commit) {
  const summary = summarize(readRaw(RESULTS), { lengths: LENGTHS, commit });
  writeFileSync(path.join(RESULTS, `summary-${summary.date}.json`), `${JSON.stringify(summary, null, 2)}\n`);
  const page = resultsPage(summary);
  writeFileSync(path.resolve(RESULTS, '../RESULTS.md'), page);
  console.log(page);
}

async function confirmed(yes) {
  if (yes || !process.stdin.isTTY) {
    return yes;
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question('Spend this? Type yes: ');
  prompt.close();
  return answer.trim() === 'yes';
}

async function main() {
  const { values } = parseArgs({ options: {
    estimate: { type: 'boolean', default: false }, yes: { type: 'boolean', default: false },
    summarize: { type: 'boolean', default: false }, budget: { type: 'string', default: '5' },
    repeats: { type: 'string', default: '1' }, parts: { type: 'string', default: 'core' },
  } });
  const parts = values.parts.split(',');
  const [repeats, limit] = [Number(values.repeats), Number(values.budget)];
  const known = parts.every((part) => PARTS.includes(part)) && (!parts.includes('expiry') || parts.includes('core'));
  if (!known || !(limit > 0) || !(Number.isInteger(repeats) && repeats >= 1)) {
    throw new Error(`--parts takes ${PARTS.join(', ')} (expiry needs core), --repeats and --budget a number above 0`);
  }
  const { dir, commit } = pinnedCheckout();
  if (values.summarize) {
    saveSummary(commit);
    return;
  }
  const prices = await livePrices();
  const readme = readFileSync(path.join(dir, 'README.md'), 'utf8');
  // The budget is for all of Phase 2, so what earlier runs spent counts.
  mkdirSync(RESULTS, { recursive: true });
  const before = readRaw(RESULTS).reduce((sum, line) => sum + (line.usage?.cost ?? 0), 0);
  const cost = estimate({ prices, readme, repeats, parts });
  console.log(`AI Connect commit ${commit}, ${MODEL}`);
  console.table(cost.rows.map((row) => ({ what: row.what, usual: usd(row.usual), most: usd(row.most) })));
  console.log(`Estimate ${usd(cost.usual)}, at most ${usd(cost.most)}. Spent before: ${usd(before)}.`
    + ` Stops at ${usd(limit)} in all.`);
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
  const runId = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const date = runId.slice(0, 10);
  const budget = new Budget(limit - before);
  const bench = new Bench({ key, prices, budget, write: (line) => {
    const saved = JSON.stringify({ aiconnectCommit: commit, ...line });
    appendFileSync(path.join(RESULTS, `raw-${date}.jsonl`), `${saved}\n`);
  } });
  const chats = await runMeasure({ bench, sdk: await loadSdk(dir), readme, runId, repeats, parts });
  writeFileSync(path.join(RESULTS, `chats-${runId.replaceAll(':', '')}.json`), `${JSON.stringify({
    aiconnectCommit: commit, run: runId, prices: { [MODEL]: prices.get(MODEL) }, chats,
  }, null, 2)}\n`);
  saveSummary(commit);
  for (const chat of chats.filter(({ error }) => error)) {
    console.log(`${chat.arm} ${chat.repeat} stopped after ${chat.answered} questions: ${chat.error}`);
  }
  console.log(`This run spent ${usd(budget.spent)}.${bench.stopped ? ` Stopped early: ${bench.stopped}.` : ''}`);
}

if (import.meta.main) {
  await main();
}

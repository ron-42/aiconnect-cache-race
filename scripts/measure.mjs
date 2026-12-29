// What prompt caching saves on Claude in a real AI Connect chat, on Claude's API directly. AI Connect's own loop and
// guard run a docs assistant without caching (OFF). Each request it sent is then sent again with caching on (ON), in
// the same order, so both arms carry the same input.
//
//   node scripts/measure.mjs --estimate                       the estimate only, no key needed
//   node --env-file=.env scripts/measure.mjs --part core      5 questions, OFF then ON; its first 1 and 3 count too
//   ... --part live      3 questions with caching on, from start to end
//   ... --part long      10 questions, OFF then ON
//   ... --part expiry    the first 3 questions of the last core run, with a 6 minute gap before question 3
//   node scripts/measure.mjs --summarize                      writes RESULTS.md and results/summary.json again

import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { docsTools, QUESTIONS, runChat } from '../shared/docsChat.mjs';
import { ClaudeBench, claudeSession, MODEL, PRICES } from './lib/claude.mjs';
import { Budget, CACHE_FIELD } from './lib/openrouter.mjs';
import { readRaw, resultsPage, spentIn, summarize } from './lib/summary.mjs';

// The SDK from npm, 0.1.29, which its registry record says was built from this commit.
export const SDK = { version: '0.1.29', commit: '24311fbb32c3eb40ed950b17cacc3278eb0309df' };
export const LENGTHS = [1, 3, 5, 10];
const ROOT = path.resolve(import.meta.dirname, '..');
const RESULTS = path.join(ROOT, 'results');
const README = path.join(ROOT, 'shared/aiconnect-readme.md');
const PARTS = { core: 5, live: 3, long: 10, expiry: 3 };
const LIVE_TOKENS = 800;
const REPLAY_TOKENS = 16;
const GAP_MS = 6 * 60_000;

// One chat through the SDK, from start to end. It gives the requests it sent with the question of each.
export async function liveChat(bench, sdk, { meta, questions, readme, caching = false, log = () => undefined }) {
  const nonce = randomUUID();
  const requests = [];
  let question = 0;
  let step = 0;
  const session = claudeSession(bench, {
    caching, maxTokens: LIVE_TOKENS,
    place: () => ({ ...meta, question, call: (step += 1) }),
    onBody: (body, { question: asked, call }) => requests.push({ question: asked, call, body }),
  });
  const chat = await runChat({
    sdk, session, tools: docsTools(readme), nonce, questions,
    beforeQuestion: async (number) => {
      question = number;
    },
    onAnswer: (number) => log(`${meta.arm} question ${number} answered`),
  });
  return { nonce, requests, ...chat };
}

// The same requests in the same order with caching on. The nonce, the field and the answer's limit change.
export async function replay(bench, { meta, nonce, requests, gapBefore, gapMs = 0, wait = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
  const fresh = randomUUID();
  let last = 0;
  for (const { question, call, body } of requests) {
    if (question === gapBefore && last < gapBefore) {
      await wait(gapMs);
    }
    last = question;
    const same = JSON.parse(JSON.stringify(body).replaceAll(nonce, fresh));
    await bench.call({ ...same, max_tokens: REPLAY_TOKENS, ...CACHE_FIELD }, { ...meta, question, call });
  }
}

// About 3 calls a question, each carrying everything before it: a page or a list of matches, and a short answer.
export function estimate(part) {
  const questions = PARTS[part];
  const calls = questions * 3;
  const tokens = Array.from({ length: calls }, (_, index) => 900 + index * 950);
  const off = tokens.reduce((sum, count) => sum + count, 0) * PRICES.input;
  const last = tokens.at(-1);
  const on = last * PRICES.cacheWrite + (tokens.reduce((sum, count) => sum + count, 0) - last) * PRICES.cacheRead;
  const answers = questions * 700 * PRICES.output;
  return { core: off + on + answers, long: off + on + answers, live: on + answers, expiry: on + last * PRICES.cacheWrite }[part];
}

function lastCore() {
  const name = readdirSync(RESULTS).filter((file) => /^requests-.*-core\.json$/.test(file)).toSorted().at(-1);
  if (!name) {
    throw new Error('The expiry part needs a core run first');
  }
  return JSON.parse(readFileSync(path.join(RESULTS, name), 'utf8'));
}

export function save() {
  const summary = summarize(readRaw(RESULTS), { lengths: LENGTHS, commit: SDK.commit });
  writeFileSync(path.join(RESULTS, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  writeFileSync(path.join(ROOT, 'RESULTS.md'), resultsPage(summary, SDK));
  return summary;
}

async function main() {
  const { values } = parseArgs({ options: {
    estimate: { type: 'boolean', default: false }, summarize: { type: 'boolean', default: false },
    part: { type: 'string', default: 'core' }, budget: { type: 'string', default: '1.95' },
  } });
  if (values.summarize) {
    save();
    return;
  }
  const { part } = values;
  if (!(part in PARTS)) {
    throw new Error(`--part takes ${Object.keys(PARTS).join(', ')}`);
  }
  mkdirSync(RESULTS, { recursive: true });
  const before = spentIn(readRaw(RESULTS));
  console.log(`${part}: about $${estimate(part).toFixed(2)}. Spent before: $${before.toFixed(4)}. Limit in all: $${values.budget}.`);
  if (values.estimate) {
    return;
  }
  if (!process.env.CLAUDE_TEST_KEY) {
    throw new Error('CLAUDE_TEST_KEY is not set: run with node --env-file=.env');
  }
  const run = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const raw = path.join(RESULTS, `raw-${run.slice(0, 10)}.jsonl`);
  const budget = new Budget(Number(values.budget) - before);
  const bench = new ClaudeBench({ key: process.env.CLAUDE_TEST_KEY, budget, write: (line) => {
    appendFileSync(raw, `${JSON.stringify({ aiconnectCommit: SDK.commit, ...line })}\n`);
  } });
  const sdk = await import('@tensorpass/aiconnect');
  const readme = readFileSync(README, 'utf8');
  const log = (text) => console.log(text);
  const questions = QUESTIONS.slice(0, PARTS[part]);
  const meta = { run, repeat: 1, part };
  try {
    if (part === 'expiry') {
      const core = lastCore();
      const requests = core.requests.filter(({ question }) => question <= PARTS.expiry);
      await replay(bench, {
        meta: { run: core.run, repeat: 1, part, arm: 'expired' }, nonce: core.nonce, requests,
        gapBefore: PARTS.expiry, gapMs: GAP_MS,
      });
    } else {
      const caching = part === 'live';
      const chat = await liveChat(bench, sdk, { meta: { ...meta, arm: caching ? 'live-on' : 'off' }, questions, readme, caching, log });
      const file = path.join(RESULTS, `requests-${run.replaceAll(':', '')}-${part}.json`);
      writeFileSync(file, `${JSON.stringify({ run, model: MODEL, sdk: SDK, ...chat })}\n`);
      if (chat.error) {
        console.log(`Stopped after ${chat.answered} questions: ${chat.error}`);
      }
      if (!caching) {
        await replay(bench, { meta: { ...meta, arm: 'on' }, nonce: chat.nonce, requests: chat.requests });
      }
    }
  } finally {
    save();
    console.log(`This part spent $${budget.spent.toFixed(4)}, $${(before + budget.spent).toFixed(4)} in all.`);
  }
}

if (import.meta.main) {
  await main();
}


// The measurement against a fake Claude, with the SDK's real loop, guard and session: no key, no network, no cost.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { docsTools, GUARD_POLICY, instructionsFor, PAGE_CHARACTERS, QUESTIONS } from '../shared/docsChat.mjs';
import { Budget } from './lib/openrouter.mjs';
import { pinnedCheckout } from './lib/pinned.mjs';
import { resultsPage, summarize } from './lib/summary.mjs';
import { Bench, estimate, LENGTHS, loadSdk, MODEL, nonceIn, runMeasure } from './measure.mjs';
import { AUTO } from './probe.mjs';

const { dir, commit } = pinnedCheckout();
const sdk = await loadSdk(dir);
const readme = readFileSync(path.join(dir, 'README.md'), 'utf8');
const price = { input: 2e-6, output: 1e-5, cacheRead: 1e-7, cacheWrite: 2.5e-6 };
const prices = new Map([[MODEL, price], ['~anthropic/claude-opus-latest', price]]);

// A Claude that searches, reads a page, then answers. It caches as Claude does: only when asked, at the end of the
// request, and it reads the longest start it holds.
function fakeClaude({ bodies = [], zeroAt } = {}) {
  const held = new Map();
  let served = 0;
  return async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    served += 1;
    const texts = body.messages.map((message) => JSON.stringify(message));
    const sizes = texts.map((text) => Math.ceil(text.length / 4));
    const total = sizes.reduce((a, b) => a + b, 0);
    let read = 0;
    if (body.cache_control) {
      for (let end = texts.length; end > 0 && !read; end -= 1) {
        read = held.get(texts.slice(0, end).join()) ?? 0;
      }
      held.set(texts.join(), total);
    }
    const written = body.cache_control ? total - read : 0;
    const input = (total - read - written) * price.input + read * price.cacheRead + written * price.cacheWrite;
    const since = body.messages.length - 1 - body.messages.findLastIndex(({ role }) => role === 'user');
    const tool = [['search_docs', { query: 'wallet' }], ['read_page', { page: 'the-site-key' }]][since / 2];
    const made = tool && { name: tool[0], arguments: JSON.stringify(tool[1]) };
    const delta = made
      ? { tool_calls: [{ index: 0, id: `c${served}`, function: made }] } : { content: 'The docs say so.' };
    const usage = served === zeroAt ? { prompt_tokens: 0, completion_tokens: 0, cost: 0 } : {
      prompt_tokens: total, completion_tokens: 10, cost: input + 1e-4,
      prompt_tokens_details: { cached_tokens: read, cache_write_tokens: written },
      cost_details: { upstream_inference_prompt_cost: input },
    };
    const event = {
      id: 'g', model: MODEL, provider: 'Anthropic', usage,
      choices: [{ delta, finish_reason: tool ? 'tool_calls' : 'stop' }],
    };
    return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
  };
}

async function measure({ fetchImpl, limit = 100, ...options } = {}) {
  const lines = [];
  const bench = new Bench({
    key: 'k', prices, budget: new Budget(limit), fetchImpl: fetchImpl ?? fakeClaude(),
    write: (line) => lines.push({ aiconnectCommit: commit, ...line }),
  });
  const chats = await runMeasure({
    bench, sdk, readme, runId: 'test', repeats: 1, parts: ['core'], expiryGapMs: 0, ...options,
  });
  return { lines, chats, bench };
}

test('the ON arm plays the same requests, with only the nonce, the field and the answer limit changed', async () => {
  const bodies = [];
  await measure({ fetchImpl: fakeClaude({ bodies }) });
  const [off, on] = [bodies.filter((body) => !body.cache_control), bodies.filter((body) => body.cache_control)];
  assert.equal(off.length, 30);
  assert.equal(on.length, 30);
  const [offNonce, onNonce] = [nonceIn(off[0]), nonceIn(on[0])];
  assert.notEqual(offNonce, onNonce);
  // The fake numbers its calls as it serves them, so the ids are the same in both arms only when the bodies are.
  off.forEach((body, index) => {
    const { cache_control: field, max_tokens: limit, ...same } = on[index];
    assert.deepEqual(field, { type: 'ephemeral' });
    assert.equal(limit, 16);
    assert.equal(JSON.stringify(same).replaceAll(onNonce, offNonce), JSON.stringify(body));
  });
});

test('the summary compares both arms at each length, and a chat of one question may lose', async () => {
  const { lines } = await measure({ repeats: 2 });
  const { rows, claudeProviders } = summarize(lines, { lengths: LENGTHS, commit });
  assert.deepEqual(rows.map((row) => [row.questions, row.repeats]), [[1, 2], [3, 2], [5, 2], [10, 2]]);
  assert.deepEqual(rows.map((row) => row.off.calls.median), [3, 9, 15, 30]);
  assert.ok(rows[3].inputSaving.median > rows[1].inputSaving.median);
  assert.ok(rows[3].billSaving.median < rows[3].inputSaving.median);
  assert.deepEqual(claudeProviders, { Anthropic: 120 });
});

test('a call with no token count leaves its chat length out instead of counting as free', async () => {
  const { lines } = await measure({ fetchImpl: fakeClaude({ zeroAt: 40 }) });
  const { rows, unmeasuredCalls } = summarize(lines, { lengths: LENGTHS, commit });
  assert.equal(unmeasuredCalls, 1);
  assert.equal(rows[3].repeats, 0);
});

test('the live, expired and auto arms carry the field, and the auto calls name the model that answered', async () => {
  const bodies = [];
  const { lines, chats } = await measure({
    fetchImpl: fakeClaude({ bodies }), parts: ['core', 'live', 'expiry', 'auto'],
  });
  const count = (arm) => lines.filter((line) => line.arm === arm).length;
  assert.deepEqual(['off', 'on', 'expired', 'live-on', 'auto-on'].map(count), [30, 30, 9, 15, 45]);
  assert.equal(bodies.filter((body) => !body.cache_control).length, 30);
  assert.equal(bodies.filter((body) => body.model === AUTO).length, 45);
  const summary = summarize(lines, { lengths: LENGTHS, commit });
  assert.deepEqual([summary.auto.chats, summary.auto.claudeCalls, summary.auto.calls], [3, 45, 45]);
  assert.equal(summary.expired.questions, 3);
  assert.ok(chats.every((chat) => chat.error === null));
  const page = resultsPage(summary);
  assert.match(page, /^# .*Claude/);
  assert.doesNotMatch(page, /undefined|NaN|null/);
});

test('the run stops at the budget, and an account out of credit stops at once', async () => {
  const short = await measure({ limit: 0.05 });
  assert.ok(short.bench.budget.spent <= 0.05);
  assert.match(short.bench.stopped, /budget/);
  const broke = await measure({ fetchImpl: async () => new Response('{"error":{"message":"no"}}', { status: 402 }) });
  assert.equal(broke.lines.length, 1);
  assert.match(broke.bench.stopped, /no credit left/);
});

test('no question of the chat trips the SDK\'s question guard', () => {
  const guard = sdk.createChatGuard(GUARD_POLICY);
  assert.equal(QUESTIONS.length, 10);
  QUESTIONS.forEach((question) => assert.deepEqual(guard.checkQuestion(question), { ok: true }, question));
});

test('search_docs gives 8 short matches and read_page one section of at most 8,000 characters', async () => {
  const tools = docsTools(readme);
  const matches = JSON.parse(await tools.callTool('search_docs', { query: 'tool approval second factor' }));
  assert.equal(matches.length, 8);
  assert.ok(matches.some(({ page }) => page === 'tool-approval'));
  assert.ok(matches.every(({ text }) => text.length <= 220));
  const page = await tools.callTool('read_page', { page: 'tool-approval' });
  assert.ok(page.startsWith('### Tool approval') && page.length === PAGE_CHARACTERS);
  assert.match(await tools.callTool('read_page', { page: 'nothing' }), /No page/);
});

test('the estimate grows with the repeats, and the most is above the usual', () => {
  const one = estimate({ prices, readme, repeats: 1, parts: ['core'] });
  const three = estimate({ prices, readme, repeats: 3, parts: ['core'] });
  assert.ok(one.most > one.usual && Math.abs(three.usual - 3 * one.usual) < 1e-9);
  assert.match(instructionsFor('n'), /^Session n\./);
});

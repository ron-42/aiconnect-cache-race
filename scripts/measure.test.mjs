// The measurement against a played Claude that caches as the docs say: a prompt read up to the longest prefix an
// earlier call wrote, and the rest written. No network and no spending.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import * as sdk from '@tensorpass/aiconnect';
import { answerOf, claudeBody, ClaudeBench, costOf } from './lib/claude.mjs';
import { Budget } from './lib/openrouter.mjs';
import { resultsPage, summarize } from './lib/summary.mjs';
import { liveChat, replay, SDK } from './measure.mjs';

const readme = readFileSync(path.resolve(import.meta.dirname, '../shared/aiconnect-readme.md'), 'utf8');
const QUESTIONS = ['What is AI Connect?', 'How do I add it to React?', 'Which packages?'];

// Answers each question after one search and one page. It keeps every cached prefix for as long as `alive` says.
function playedClaude() {
  const seen = { bodies: [], cache: [], alive: true };
  const fetchImpl = async (url, init) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    const { cache_control: field, max_tokens: limit, ...body } = JSON.parse(init.body);
    seen.bodies.push({ ...body, field, limit });
    const blocks = [JSON.stringify(body.tools), body.system, ...body.messages.flatMap(({ role, content }) => content.map((part) => role + JSON.stringify(part)))];
    const tokens = (parts) => parts.reduce((total, part) => total + Math.ceil(part.length / 4), 0);
    const usage = { input_tokens: tokens(blocks), cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 20 };
    if (field) {
      const hit = Math.max(0, ...(seen.alive ? seen.cache : []).filter((cached) => cached.every((part, index) => part === blocks[index])).map(({ length }) => length));
      usage.cache_read_input_tokens = tokens(blocks.slice(0, hit));
      usage.cache_creation_input_tokens = tokens(blocks.slice(hit));
      usage.input_tokens = 0;
      seen.cache.push(blocks);
    }
    const last = body.messages.at(-1).content;
    const results = last.filter(({ type }) => type === 'tool_result');
    const lastText = JSON.stringify(last);
    const use = (name, input) => ({ stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: `t${seen.bodies.length}`, name, input }] });
    const reply = !results.length ? use('search_docs', { query: 'react' })
      : lastText.includes('score') || lastText.includes('page') && !lastText.includes('```') && body.messages.at(-2).content.some(({ name }) => name === 'search_docs')
        ? use('read_page', { page: 'what-ai-connect-is' })
        : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'It is an SDK.' }] };
    return new Response(JSON.stringify({ model: body.model, usage, ...reply }), { headers: { 'request-id': 'req_1' } });
  };
  return { seen, fetchImpl };
}

function benchOf(fetchImpl, limit = 100) {
  const lines = [];
  const budget = new Budget(limit);
  const bench = new ClaudeBench({ key: 'sk-ant-test', budget, fetchImpl, retryMs: 0, write: (line) => lines.push({ aiconnectCommit: SDK.commit, ...line }) });
  return { bench, lines, budget };
}

test('the SDK messages become Claude messages, with the tool results of a run in one user turn', () => {
  const body = claudeBody({ messages: [
    { role: 'system', content: 'Be brief' }, { role: 'user', content: 'Hi' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'one', arguments: { x: 1 } }, { id: 'b', name: 'two', arguments: {} }] },
    { role: 'tool', toolCallId: 'a', name: 'one', content: 'A' }, { role: 'tool', toolCallId: 'b', name: 'two', content: 'B' },
    { role: 'assistant', content: '' },
  ], tools: [{ name: 'one', description: 'd', inputSchema: { type: 'object' } }] }, 800);
  assert.equal(body.system, 'Be brief');
  assert.deepEqual(body.tools, [{ name: 'one', description: 'd', input_schema: { type: 'object' } }]);
  assert.deepEqual(body.messages.map(({ role, content }) => [role, content.map(({ type }) => type)]),
    [['user', ['text']], ['assistant', ['tool_use', 'tool_use']], ['user', ['tool_result', 'tool_result']]]);
});

test('Claude\'s answer keeps its text and calls, and its input counts the cached and written tokens', () => {
  const answer = answerOf({ model: 'm', stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Look' }, { type: 'tool_use', id: 't', name: 'one', input: { q: 1 } }],
    usage: { input_tokens: 3, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 7 } });
  assert.deepEqual(answer, { model: 'm', finishReason: 'toolCalls', message: { role: 'assistant', content: 'Look', toolCalls: [{ id: 't', name: 'one', arguments: { q: 1 } }] },
    usage: { inputTokens: 113, outputTokens: 7, cachedInputTokens: 100 } });
});

test('the cost of a call follows the prices of the docs', () => {
  const million = { input_tokens: 1e6, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6, output_tokens: 1e6 };
  const { input, total } = costOf(million);
  assert.equal(input.toFixed(4), '4.6000');
  assert.equal(total.toFixed(4), '14.6000');
});

test('the ON arm sends the requests of the OFF arm again with a new nonce and the field, and reads the cache', async () => {
  const { seen, fetchImpl } = playedClaude();
  const { bench, lines, budget } = benchOf(fetchImpl);
  const meta = { run: 'r', repeat: 1 };
  const chat = await liveChat(bench, sdk, { meta: { ...meta, arm: 'off' }, questions: QUESTIONS, readme });
  assert.equal(chat.error, null);
  assert.equal(chat.answered, 3);
  await replay(bench, { meta: { ...meta, arm: 'on' }, nonce: chat.nonce, requests: chat.requests });
  const half = seen.bodies.length / 2;
  const [off, on] = [seen.bodies.slice(0, half), seen.bodies.slice(half)];
  assert.ok(off.every(({ field, limit }) => field === undefined && limit === 800));
  assert.ok(on.every(({ field, limit }) => field.type === 'ephemeral' && limit === 16));
  const nonceOf = ({ system }) => /Session ([0-9a-f-]{36})\./.exec(system)[1];
  assert.notEqual(nonceOf(off[0]), nonceOf(on[0]));
  on.forEach((body, index) => assert.equal(JSON.stringify(body.messages), JSON.stringify(off[index].messages)));

  const summary = summarize(lines, { lengths: [1, 3, 5], commit: SDK.commit });
  assert.deepEqual(summary.rows.map(({ questions, repeats }) => [questions, repeats]), [[1, 1], [3, 1]]);
  assert.ok(summary.rows[1].inputSaving.median > summary.rows[0].inputSaving.median);
  assert.equal(summary.recorded, null);
  assert.equal(summary.spent.toFixed(9), budget.spent.toFixed(9));
  assert.match(resultsPage(summary, SDK), /\| 3 \| 1 \|/);
});

test('the race plays the run whose saving is the median, and the first calls alone cost more', () => {
  const line = (run, arm, question, read, call) => ({
    aiconnectCommit: SDK.commit, run, repeat: 1, arm, question, call, status: 200, error: null, finishReason: 'stop', at: run, cost: 1,
    claudeUsage: { input_tokens: 10, cache_read_input_tokens: read }, inputCost: arm === 'off' ? 1 : 1.25 - read / 10,
  });
  const run = (name, read) => ['off', 'on'].flatMap((arm) => [1, 2, 3, 4, 5].map((question) => line(name, arm, question, arm === 'on' && question > 1 ? read : 0, question)));
  const summary = summarize([...run('a', 9), ...run('b', 5), ...run('c', 7)], { lengths: [5], commit: SDK.commit });
  assert.equal(summary.recorded.run, 'c');
  assert.equal(summary.recorded.questions.length, 5);
  assert.equal(summary.oneCall.inputSaving.median, -0.25);
});

test('a gap past the cache\'s life writes the whole prompt again', async () => {
  const { seen, fetchImpl } = playedClaude();
  const { bench, lines } = benchOf(fetchImpl);
  const meta = { run: 'r', repeat: 1 };
  const chat = await liveChat(bench, sdk, { meta: { ...meta, arm: 'off' }, questions: QUESTIONS, readme });
  await replay(bench, { meta: { ...meta, arm: 'expired' }, nonce: chat.nonce, requests: chat.requests, gapBefore: 3, gapMs: 360_000, wait: async (ms) => {
    assert.equal(ms, 360_000);
    seen.cache.length = 0;
  } });
  const third = lines.find(({ arm, question }) => arm === 'expired' && question === 3);
  assert.equal(third.claudeUsage.cache_read_input_tokens, 0);
  assert.ok(summarize(lines, { lengths: [3], commit: SDK.commit }).expired.inputSaving.median < 1);
});

test('the run stops before a call the budget does not cover', async () => {
  const { seen, fetchImpl } = playedClaude();
  const { bench } = benchOf(fetchImpl, 0.02);
  const chat = await liveChat(bench, sdk, { meta: { run: 'r', repeat: 1, arm: 'off' }, questions: QUESTIONS, readme });
  assert.match(chat.error, /the budget is used up/);
  assert.ok(seen.bodies.length >= 1 && seen.bodies.length < 9);
});

test('a refusal is written without the key, and an overload is tried once more', async () => {
  let calls = 0;
  const overloaded = benchOf(async () => {
    calls += 1;
    return new Response('{"error":"overloaded"}', { status: 529 });
  });
  await assert.rejects(overloaded.bench.call({ model: 'm', max_tokens: 1, messages: [] }, {}), /529/);
  assert.equal(calls, 2);
  const refused = benchOf(async () => new Response('bad key sk-ant-abc-123', { status: 401 }));
  await assert.rejects(refused.bench.call({ model: 'm', max_tokens: 1, messages: [] }, {}), /401/);
  assert.equal(refused.lines[0].error, 'bad key [key]');
  assert.equal(refused.lines[0].cost, 0);
});

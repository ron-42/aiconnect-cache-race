// The probe against a fake OpenRouter: no key, no network, no cost.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Budget, call, inputCost, livePrices, redact } from './lib/openrouter.mjs';
import { AUTO, estimate, pricesFor, runProbe, summarize } from './probe.mjs';

const CLAUDE = 'anthropic/claude-sonnet-5.6';
const price = (input) => ({ input, output: input * 5, cacheRead: input * 0.05, cacheWrite: input * 1.25 });
const prices = new Map([
  [CLAUDE, price(2e-6)], ['openai/x', price(1e-6)], ['~openai/gpt-astra-latest', price(8e-6)],
  [AUTO, { input: -1, output: -1, cacheRead: -1, cacheWrite: -1 }],
]);
const requestBody = (model, { messages, options }) => (
  { model, stream: true, messages, max_tokens: options.maxTokens }
);

function answer({ model = CLAUDE, provider = 'Anthropic', usage }) {
  const events = [
    { id: 'gen-1', model, provider, choices: [{ delta: { content: 'Hi' }, finish_reason: null }] },
    { id: 'gen-1', model, provider, choices: [{ delta: {}, finish_reason: 'length' }], usage },
  ];
  const lines = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
  return new Response(`: OPENROUTER PROCESSING\n\n${lines}data: [DONE]\n\n`);
}

// Caches a prompt only when the field is there, as Claude does.
function fakeRouter(bodies = [], modelOf = (body) => body.model) {
  const held = new Set();
  return async (url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const prefix = JSON.stringify(body.messages);
    const read = body.cache_control && held.has(prefix);
    const written = body.cache_control && !read;
    if (written) {
      held.add(prefix);
    }
    const input = 1000 * 2e-6 * (read ? 0.05 : written ? 1.25 : 1);
    return answer({ model: modelOf(body), usage: {
      prompt_tokens: 1000, completion_tokens: 1, cost: input + 1e-5,
      prompt_tokens_details: { cached_tokens: read ? 1000 : 0, cache_write_tokens: written ? 1000 : 0 },
      cost_details: { upstream_inference_prompt_cost: input },
    } });
  };
}

const probe = (options) => runProbe({
  targets: [{ model: CLAUDE, runs: 1 }], prices, doc: 'text', requestBody, key: 'k', budget: new Budget(1), gapMs: 0,
  ...options,
});

test('only the ON arm carries the field, and no two prompts of different arms share a start', async () => {
  const bodies = [];
  await probe({ fetchImpl: fakeRouter(bodies) });
  assert.equal(bodies.length, 4);
  assert.equal(bodies.filter((body) => body.cache_control?.type === 'ephemeral').length, 2);
  const start = (body) => body.messages[0].content.slice(0, 40);
  assert.equal(new Set(bodies.map(start)).size, 2);
  const [off, on] = [bodies.find((body) => !body.cache_control), bodies.find((body) => body.cache_control)];
  assert.notEqual(start(off), start(on));
});

test('a call keeps its status, model, provider and whole usage', async () => {
  const { calls } = await probe({ fetchImpl: fakeRouter() });
  const second = calls.find((item) => item.arm === 'on' && item.position === 2);
  assert.equal(second.status, 200);
  assert.equal(second.answeredBy, CLAUDE);
  assert.equal(second.provider, 'Anthropic');
  assert.equal(second.usage.prompt_tokens_details.cached_tokens, 1000);
});

test('the summary gives the change of a pair: 1.25 + 0.05 against 2 is 35% less', async () => {
  const { calls } = await probe({ fetchImpl: fakeRouter() });
  const [{ verdict }] = summarize(calls, [{ model: CLAUDE }]).models;
  assert.ok(Math.abs(verdict.change + 0.35) < 1e-9);
  assert.equal(verdict.costlier, false);
});

test('a model that refuses the field is reported so, and its error holds no key or user id', async () => {
  const router = fakeRouter();
  const refusal = '{"error":{"message":"bad sk-or-v1-abc"},"user_id":"user_42"}';
  const { calls } = await probe({ fetchImpl: async (url, init) => (
    JSON.parse(init.body).cache_control ? new Response(refusal, { status: 400 }) : router(url, init)
  ) });
  assert.equal(summarize(calls, [{ model: CLAUDE }]).models[0].verdict, 'fails with the field');
  assert.doesNotMatch(JSON.stringify(calls), /sk-or-|user_42/);
});

test('the Auto Router is compared only between calls the same model answered', async () => {
  const { calls } = await probe({
    targets: [{ model: AUTO, runs: 1 }],
    fetchImpl: fakeRouter([], (body) => (body.cache_control ? CLAUDE : 'openai/x')),
  });
  const { auto } = summarize(calls, [{ model: AUTO }]);
  assert.equal(auto.byClaude, 2);
  assert.equal(auto.answered, 4);
  assert.deepEqual(summarize(calls, [{ model: AUTO }]).sameSource, []);
});

const saved = (arm, position, provider, tokens, cost) => ({
  model: CLAUDE, run: 0, arm, position, final: true, status: 200, error: null, answeredBy: CLAUDE, provider,
  usage: { prompt_tokens: tokens }, inputCost: cost,
});

test('an answer that reports no tokens is accepted but not measured, and never counts as free', () => {
  const { off } = summarize([
    saved('off', 1, 'A', 1000, 0.002), saved('off', 2, 'A', 0, 0),
    saved('on', 1, 'A', 1000, 0.0025), saved('on', 2, 'A', 1000, 0.0001),
  ], [{ model: CLAUDE }]).models[0];
  assert.deepEqual([off.accepted, off.measured, off.pairInputCosts], [2, 1, []]);
});

test('calls of two providers give no cost change, and only the same provider is compared', () => {
  const { models, sameSource } = summarize([
    saved('off', 1, 'A', 1000, 0.002), saved('off', 2, 'B', 1000, 0.004),
    saved('on', 1, 'A', 1000, 0.002), saved('on', 2, 'A', 1000, 0.002),
  ], [{ model: CLAUDE }]);
  assert.match(models[0].verdict, /several providers/);
  assert.deepEqual(sameSource, [{ source: `${CLAUDE} via A, call 1`, off: [2], on: [2], change: 0 }]);
});

test('a busy answer is tried once more and both tries are kept', async () => {
  const router = fakeRouter();
  let refused = false;
  const { calls } = await probe({ fetchImpl: async (url, init) => {
    if (!refused) {
      refused = true;
      return new Response('busy', { status: 429 });
    }
    return router(url, init);
  } });
  assert.equal(calls.length, 5);
  assert.equal(calls.filter((item) => item.final).length, 4);
});

test('calls stop before the budget is passed, also when they run at the same time', async () => {
  // 3,000 characters reserve a little more than the 1,000 tokens the fake router bills.
  const budget = new Budget(0.015);
  const { calls, skipped } = await probe({
    targets: [{ model: CLAUDE, runs: 5 }], budget, doc: 'x'.repeat(3000), fetchImpl: fakeRouter(),
  });
  assert.ok(budget.spent <= 0.015);
  assert.ok(calls.length < 20);
  assert.ok(skipped.length > 0);
});

test('an account out of credit ends the run at its first refusal', async () => {
  const { calls, skipped } = await probe({
    targets: [{ model: CLAUDE, runs: 5 }], fetchImpl: async () => new Response('no credit', { status: 402 }),
  });
  assert.ok(calls.length <= 4);
  assert.match(skipped.at(-1).reason, /no credit left/);
});

test('a model that costs more than its reserve reserves more from then on', async () => {
  // The prompt is a few words and the fake router bills 1,000 tokens, so each call costs far more than expected.
  const budget = new Budget(0.004);
  const { calls } = await probe({ targets: [{ model: CLAUDE, runs: 5 }], budget, fetchImpl: fakeRouter() });
  // Only the two calls already running when the first cost came back may pass the budget.
  assert.equal(calls.length, 2);
});

test('a call that breaks is a record, not a throw', async () => {
  const record = await call({ body: {}, key: 'k', fetchImpl: async () => { throw new Error('no network'); } });
  assert.equal(record.status, null);
  assert.equal(record.error, 'no network');
});

test('prices come from the live list, and the Auto Router is held to the dearest latest model', async () => {
  const live = await livePrices(async () => Response.json({ data: [
    { id: 'a', pricing: { prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000001' } },
  ] }));
  assert.deepEqual(live.get('a'), { input: 2e-6, output: 1e-5, cacheRead: 1e-7, cacheWrite: 2e-6 });
  assert.equal(pricesFor(AUTO, prices).most.input, 8e-6);
  assert.throws(() => pricesFor('gone/model', prices), /not in the live model list/);
  const cost = estimate([{ model: CLAUDE, runs: 1 }, { model: AUTO, runs: 5 }], prices, 18_000);
  assert.ok(cost.usual > 0 && cost.most > cost.usual);
});

test('input cost falls back to the whole cost less the output', () => {
  assert.ok(Math.abs(inputCost({ cost: 0.01, completion_tokens: 100 }, price(2e-6)) - 0.009) < 1e-12);
  assert.equal(inputCost(null, price(1)), null);
  assert.equal(redact('sk-or-v1-abc'), '[key]');
});

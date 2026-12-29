// Claude's Messages API as an AI Connect `ProviderSession`: the SDK's messages, tools and tool results written in
// Claude's format, and Claude's answer read back, tool calls included. Every call reserves its highest cost before it
// is sent and is written to the raw file after it.
//
// Prices, the smallest cacheable prompt and the API version come from
// https://platform.claude.com/docs/en/build-with-claude/prompt-caching, read on 28 December 2026 (UTC).

import { CACHE_FIELD } from './openrouter.mjs';

export const MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
export const VERSION = '2026-10-21';
export const MODEL = 'claude-sonnet-5-6';
export const MINIMUM_CACHED_TOKENS = 512;
// USD per token.
export const PRICES = { input: 2e-6, cacheWrite: 2.5e-6, cacheRead: 0.1e-6, output: 10e-6 };
// Claude Sonnet 5.6 always thinks, and its thinking counts toward `max_tokens`. Low effort leaves room for the answer.
const EFFORT = { output_config: { effort: 'low' } };
// The probe counted 7,163 Claude tokens in 18,133 characters.
const CHARACTERS_PER_TOKEN = 2.5;

const textOf = (content) => (typeof content === 'string' ? content
  : content.filter((part) => part.type === 'text').map((part) => part.text).join('\n'));

function blocksOf(message) {
  if (message.role === 'tool') {
    return [{ type: 'tool_result', tool_use_id: message.toolCallId, content: textOf(message.content) }];
  }
  const text = textOf(message.content);
  return [
    ...(text ? [{ type: 'text', text }] : []),
    ...(message.toolCalls ?? []).map(({ id, name, arguments: input }) => ({ type: 'tool_use', id, name, input })),
  ];
}

// Claude takes the system text apart from the messages, and a run of tool results as one user message.
export function claudeBody({ messages, tools }, maxTokens) {
  const turns = [];
  for (const message of messages.filter(({ role }) => role !== 'system')) {
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    const blocks = blocksOf(message);
    // An answer cut before its first word is empty, and Claude refuses an empty block.
    if (!blocks.length) {
      continue;
    }
    if (turns.at(-1)?.role === role) {
      turns.at(-1).content.push(...blocks);
    } else {
      turns.push({ role, content: blocks });
    }
  }
  return {
    model: MODEL,
    max_tokens: maxTokens,
    ...EFFORT,
    system: messages.filter(({ role }) => role === 'system').map(({ content }) => textOf(content)).join('\n\n'),
    ...(tools?.length ? {
      tools: tools.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema })),
    } : {}),
    messages: turns,
  };
}

const FINISH = { end_turn: 'stop', stop_sequence: 'stop', max_tokens: 'length', tool_use: 'toolCalls', refusal: 'contentFilter' };

// Thinking blocks are left out: the SDK has no place for Claude's own blocks.
export function answerOf(reply) {
  const text = reply.content.filter(({ type }) => type === 'text').map((block) => block.text).join('');
  const cut = reply.stop_reason === 'max_tokens';
  const toolCalls = cut ? [] : reply.content.filter(({ type }) => type === 'tool_use')
    .map(({ id, name, input }) => ({ id, name, arguments: input }));
  const { usage } = reply;
  return {
    message: { role: 'assistant', content: text, ...(toolCalls.length ? { toolCalls } : {}) },
    finishReason: FINISH[reply.stop_reason] ?? 'stop',
    model: reply.model,
    usage: {
      inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
      outputTokens: usage.output_tokens,
      cachedInputTokens: usage.cache_read_input_tokens ?? 0,
    },
  };
}

export function costOf(usage) {
  const input = usage.input_tokens * PRICES.input
    + (usage.cache_creation_input_tokens ?? 0) * PRICES.cacheWrite
    + (usage.cache_read_input_tokens ?? 0) * PRICES.cacheRead;
  return { input, total: input + usage.output_tokens * PRICES.output };
}

export const mostOf = (body) => (JSON.stringify(body).length / CHARACTERS_PER_TOKEN) * PRICES.cacheWrite
  + body.max_tokens * PRICES.output;

const redact = (text) => String(text).replace(/sk-ant-[\w-]+/g, '[key]').slice(0, 500);
const RETRIED = new Set([429, 500, 502, 503, 504, 529]);

// The key, the money, the network and the file, shared by every call.
export class ClaudeBench {
  constructor({ key, budget, write, fetchImpl = fetch, retryMs = 5000 }) {
    Object.assign(this, { key, budget, write, fetchImpl, retryMs });
  }

  // One call, sent again once after a failure that may pass. It throws when the budget does not cover it, and when
  // Claude refuses it.
  async call(body, meta) {
    for (let attempt = 1; ; attempt += 1) {
      const reserved = mostOf(body);
      if (!this.budget.reserve(reserved)) {
        throw new Error('Stopped: the budget is used up');
      }
      const line = { ...meta, model: body.model, at: new Date().toISOString(), status: null, error: null };
      let reply = null;
      try {
        const response = await this.fetchImpl(MESSAGES_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': this.key, 'anthropic-version': VERSION },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(120_000),
        });
        line.status = response.status;
        line.requestId = response.headers.get('request-id');
        const text = await response.text();
        if (response.ok) {
          reply = JSON.parse(text);
        } else {
          line.error = redact(text);
        }
      } catch (failure) {
        line.error = redact(failure.message);
      }
      const again = !reply && attempt === 1 && (line.status === null || RETRIED.has(line.status));
      if (reply) {
        const cost = costOf(reply.usage);
        this.budget.settle(reserved, cost.total);
        this.write({
          ...line, answeredBy: reply.model, finishReason: FINISH[reply.stop_reason] ?? reply.stop_reason,
          claudeUsage: reply.usage, inputCost: cost.input, cost: cost.total,
        });
        return reply;
      }
      // A call with no answer may still be billed, so the budget counts it at the most it can cost.
      const cost = line.status === null || line.status === 200 ? reserved : 0;
      this.budget.settle(reserved, cost);
      this.write({ ...line, cost, ...(again ? { retried: true } : {}) });
      if (!again) {
        throw new Error(`Claude answered ${line.status ?? 'nothing'}: ${line.error}`);
      }
      await new Promise((resolve) => setTimeout(resolve, this.retryMs));
    }
  }
}

// `place` names the question and the call for the raw file, and `onBody` receives each body before it is sent.
export function claudeSession(bench, { place, maxTokens, caching = false, onBody = () => undefined }) {
  return {
    providerId: 'claude',
    model: MODEL,
    chat: async (request) => {
      const body = claudeBody(request, maxTokens);
      const meta = place();
      onBody(body, meta);
      const answer = answerOf(await bench.call(caching ? { ...body, ...CACHE_FIELD } : body, meta));
      request.onStart?.({ providerName: 'Claude', model: answer.model });
      if (answer.message.content) {
        request.onText?.(answer.message.content);
      }
      return answer;
    },
  };
}

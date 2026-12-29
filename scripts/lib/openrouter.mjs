// What the paid scripts share: live prices, the budget, one streamed call with its full usage, and the input cost of
// a call.

export const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const MODELS_URL = 'https://openrouter.ai/api/v1/models';
export const CACHE_FIELD = { cache_control: { type: 'ephemeral' } };

// USD per token, from the live list. A model with no read or write price of its own pays the input price.
export async function livePrices(fetchImpl = fetch) {
  const response = await fetchImpl(MODELS_URL);
  if (!response.ok) {
    throw new Error(`The OpenRouter model list answered ${response.status}`);
  }
  const { data } = await response.json();
  return new Map(data.map(({ id, pricing }) => {
    const input = Number(pricing.prompt);
    return [id, {
      input,
      output: Number(pricing.completion),
      cacheRead: Number(pricing.input_cache_read ?? input),
      cacheWrite: Number(pricing.input_cache_write ?? input),
    }];
  }));
}

export function redact(text) {
  return String(text).replace(/sk-or-[\w-]+/g, '[key]').replace(/\buser_\w+/g, '[user]').slice(0, 500);
}

// Money is reserved before a call and settled after it, so calls running at the same time cannot pass the budget
// together.
export class Budget {
  spent = 0;
  reserved = 0;

  constructor(limit) {
    this.limit = limit;
  }

  reserve(amount) {
    if (this.spent + this.reserved + amount > this.limit) {
      return false;
    }
    this.reserved += amount;
    return true;
  }

  settle(reserved, cost) {
    this.reserved -= reserved;
    this.spent += cost;
  }
}

// Reads a streamed answer into its record: who answered, through which provider, and the whole usage.
export async function readStream(body, record, startedAt) {
  const decoder = new TextDecoder();
  let buffer = '';
  const read = (line) => {
    const data = line.startsWith('data:') ? line.slice(5).trim() : '';
    if (!data || data === '[DONE]') {
      return;
    }
    const event = JSON.parse(data);
    record.answeredBy = event.model ?? record.answeredBy;
    record.provider = event.provider ?? record.provider;
    record.generationId = event.id ?? record.generationId;
    record.usage = event.usage ?? record.usage;
    record.finishReason = event.choices?.[0]?.finish_reason ?? record.finishReason;
    if (event.choices?.length) {
      record.firstTokenMs ??= Math.round(performance.now() - startedAt);
    }
    if (event.error) {
      record.error = redact(event.error.message ?? 'stream error');
    }
  };
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    lines.forEach(read);
  }
  read(buffer);
}

export const newRecord = () => ({
  at: new Date().toISOString(), status: null, answeredBy: null, provider: null, generationId: null,
  finishReason: null, firstTokenMs: null, usage: null, error: null,
});

// One call. It never throws: a failure is a result too, and is saved like any other.
export async function call({ body, key, fetchImpl = fetch, timeoutMs = 60_000 }) {
  const record = newRecord();
  const startedAt = performance.now();
  try {
    const response = await fetchImpl(CHAT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    record.status = response.status;
    if (response.ok) {
      await readStream(response.body, record, startedAt);
    } else {
      record.error = redact(await response.text());
    }
  } catch (failure) {
    record.error = redact(failure.message);
  }
  return record;
}

// What the input of a call was billed. OpenRouter splits its cost into input and output; when it does not, the
// output is taken off at the list price. The answers differ in length, so the whole cost would compare them too.
export function inputCost(usage, price) {
  if (!usage) {
    return null;
  }
  const billed = usage.cost_details?.upstream_inference_prompt_cost;
  if (typeof billed === 'number') {
    return billed;
  }
  return typeof usage.cost === 'number' && price
    ? usage.cost - (usage.completion_tokens ?? 0) * price.output : null;
}

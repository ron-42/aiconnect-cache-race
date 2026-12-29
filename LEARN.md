# Learn this before you publish

Simple words first. Read it once, then read the diff: `git -C ~/projects/tensorpass/aiconnect show openrouter-prompt-cache`.

## What prompt caching is

A chat model has no memory. So for every answer, the page sends the whole conversation again: the instructions, every question, every answer and every tool result. The visitor pays for all of it each time.

With prompt caching, Claude keeps the start of the prompt it has already read for 5 minutes. If the next call starts with exactly the same text, Claude reads that part from the cache at a much lower price.

Prices for Claude Sonnet 5.6, per million input tokens (Claude's docs, read on 28 December 2026):

| What | Price |
|---|---|
| Normal input | $2.00 |
| Write to the cache | $2.50 (1.25x) |
| Read from the cache | $0.10 (0.05x) |

A small example, from the first two calls of the recorded run:

| Call | Input tokens | Cost, caching off | Cost, caching on |
|---|---|---|---|
| 1 | 1,295 off, 1,292 on | 0.26¢ | 0.32¢. It writes 1,288 tokens |
| 2 | 2,353 off, 2,350 on | 0.47¢ | 0.28¢. It reads 1,288 and writes 1,060 |
| Both | | 0.73¢ | 0.60¢ |

The first call costs more. The second call already wins it back. Each later call wins more, because the part to read again gets longer.

## What the patch does, line by line

There are two files with code. The rest is tests.

`packages/core/src/webAccounts/openRouterAccount.ts`

```ts
const CLAUDE_MODEL = /^~?anthropic\//;
```

A pattern that matches a model id that starts with `anthropic/` or `~anthropic/`. `^` means "at the start". `~?` means "with or without a `~`". OpenRouter uses `~` for its "latest" names.

```ts
const CLAUDE_CACHE = { cache_control: { type: 'ephemeral' } };
```

The field that asks Claude to cache. `ephemeral` is the normal cache of 5 minutes.

```ts
extraBody: CLAUDE_MODEL.test(model) ? CLAUDE_CACHE : undefined,
```

The OpenRouter account gives the field to its chat session, only when the model is a Claude model.

`packages/core/src/webAccounts/openAiCompatibleSession.ts`

```ts
extraBody?: Record<string, unknown>;
```

A new optional setting of the internal session: "fields only this provider reads". It is internal. `src/index.ts` does not export this type, so no site can see it.

```ts
body: JSON.stringify({ ...requestBody(config.model, request, reasoning), ...config.extraBody }),
```

The body is built as before, then the extra fields are added. When `extraBody` is `undefined`, `...undefined` adds nothing, so every other account sends the same body as before.

Three things use this session: OpenRouter, the TensorPass plan and the free answers. Only OpenRouter passes `extraBody`.

The tests check four cases: both Claude id forms carry the field, other OpenRouter models do not, a plan call does not, and a free answers call does not.

## Why Claude only

- The gain is measured on Claude. Without the field, Claude cached 0 tokens in our probe. With it, 7,159.
- OpenAI models already cached without the field in our probe, so the field adds nothing there.
- On Qwen, the arm with the field cost 20.7% more over 3 pairs. One missed cache caused all of it, and we do not know why. That is not proof of harm, but it is no reason to send the field.
- `openrouter/auto` picks a model per prompt. In 20 probe calls it never picked Claude.

## Why we do not trim old tool results

Trimming means deleting old tool results to make the prompt shorter. We left it out because:

- the answer guard checks links against what the tools returned. When we trimmed before the loop, the guard blocked a correct link;
- trimming changes the start of the prompt, and a changed start cannot be read from the cache;
- it can make answers worse. Caching does not change what the model reads.

## 10 questions an interviewer may ask

1. **Why is caching not on by default for Claude?** Writing the cache costs 1.25x. Claude lets the caller decide, since a prompt sent only once would cost more.
2. **When does your change cost the visitor more?** When a chat ends after one model call: about 25% more input cost. Also when the visitor waits more than 5 minutes, the cache is written again.
3. **Then why is it worth it?** AI Connect chats use tools, so even one question often takes several calls. In our runs one question already saved input cost.
4. **Does it change the answers?** The model reads the same text. Caching changes the price of the input, not its content.
5. **What must stay the same for a cache hit?** Everything from the start: tools, then the system text, then the messages. One changed character ends the match at that point.
6. **Why the top level field and not a mark on each block?** The top level field moves the cache point to the end of the conversation by itself. It needs one line, and no code that picks blocks.
7. **How do you know it works through OpenRouter?** The probe sent the same prompt twice, with and without the field. With it, the second call read 7,159 tokens from the cache. It was one pair for each id form, and Claude Platform on AWS answered all of them.
8. **Why did you measure on Claude's API and not on OpenRouter?** My OpenRouter account had no credit. The loop, the guard and the requests are AI Connect's own. I say this limit in every text.
9. **What if OpenRouter sends the call to another provider?** OpenRouter's docs say the top level field works on Anthropic, Vertex, Azure and Bedrock. We only saw Claude Platform on AWS.
10. **Is a cached prompt private?** Claude's docs say cached entries are held in memory only, are deleted soon after they expire, and are never shared between organizations. I rely on the docs for this and did not test it. Through OpenRouter, ask OpenRouter's docs too.

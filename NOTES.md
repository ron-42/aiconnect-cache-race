# Working notes

Facts checked in Phase 0, and the changes agreed at Gate 0.

- All measurements run on upstream commit `24311fbb32c3eb40ed950b17cacc3278eb0309df`, version 0.1.29. Each results file carries the SHA.
- Cache reads for Claude Sonnet 5.6 cost **0.05x** the input price on OpenRouter's live list, not 0.1x (28 December 2026). Cache writes cost 1.25x. OpenRouter's caching page still says 0.1x for all Claude models.
- Scripts read prices from https://openrouter.ai/api/v1/models at each run. No price is written in the code.
- Claude ids come in two forms: `anthropic/...` and the aliases `~anthropic/...-latest`. A Claude only rule must cover both.
- Claude can be served by Anthropic, Amazon Bedrock, Google Vertex, Azure or Claude Platform on AWS. Each call logs its provider.

## Added to Phase 2

One real browser run: their demo, signed in with OpenRouter by Ronak, `openRouterModel` set to a Claude Sonnet, 3 questions. Save a screenshot of the chat, and the usage from the network tab with `cached_tokens`. The issue needs this proof.

## Added before Phase 4

List the open pull requests that touch the same lines and say which could conflict. Seen on 28 December 2026 on the same files: #1835, #1808, #1719, #1699, #1652, #1609, #1499, #1491.

## Decided at Gate 1

- The scope of the field (every OpenRouter request, or Claude only) stays open until Phase 4.
- Every headline names Claude. No text says that every chat gets cheaper.
- Limits must name the providers that answered the Claude calls.
- Phase 2 also has the AI Wallet check (`npm run wallet-check`) and three 5 question chats on `openrouter/auto`.

## Runs that failed

- `results/probe-2026-12-28-2.json`: 10 more Qwen pairs. All 40 calls got HTTP 402, since the OpenRouter account had no credit left. Nothing was billed. The question whether Qwen's cache miss is chance is still open.

## Correction to Gate 1: Qwen

The Gate 1 table said "+0.3%" for `qwen/qwen3.8-flash`. That was the median of 3 pairs, and a median hides one bad pair. Over all 6 calls of each arm in `results/probe-2026-12-28.json`, the input cost 0.003203 USD with the field and 0.002654 USD without it: **+20.7%**. The whole difference comes from one cache miss in the 3 runs with the field. We do not know yet if that miss was chance. This is one more reason to keep the scope of the field open until Phase 4.

The summary in that file now gives the mean beside the median, and marks Qwen as costlier.

## Paused on 28 December 2026

Phase 2 and `measure.mjs` wait for the AI Wallet check. No OpenRouter calls until Ronak says so. The check uses `~/projects/tensorpass/wallet-check/`, not the page in this repository.

# Chat cache race

**On Claude, the input of the same 5-question AI Connect chat costs 75% less with prompt caching on.** That is the median of 3 runs on Claude Sonnet 5.6, on 28 December 2026 (UTC).

A chat sends the whole conversation again on every model call. Claude caches a prompt only when the request asks for it. [AI Connect](https://github.com/tensorpass/aiconnect) 0.1.29 does not ask for visitors who sign in with OpenRouter.

| Questions | Runs | Input cost, caching off | Input cost, caching on | Input saving |
|---|---|---|---|---|
| 1 | 3 | 1.5¢ | 1.0¢ | 32% (32% to 50%) |
| 3 | 3 | 8.3¢ | 2.6¢ | 69% (68% to 69%) |
| 5 | 3 | 14.6¢ | 3.7¢ | 75% (74% to 76%) |
| 10 | 1 | 50.9¢ | 8.3¢ | 84% |

Caching costs more when a chat ends after one call: 25% more input. The cache lives 5 minutes: with a 6 minute break before question 3, the saving over 3 questions was 44%.

The page: https://ron-42.github.io/aiconnect-cache-race/. It plays a recorded run, and it can run a 3-question check on your own AI account.

Every number is in [RESULTS.md](RESULTS.md) and [CHECKS.md](CHECKS.md), with the raw calls in `results/`.

## Two separate pieces of evidence

1. **The saving** was measured on Claude's API directly, with AI Connect's own conversation loop and guard.
2. **That the field works through OpenRouter** was checked with a small probe. On Claude Sonnet 5.6, the second of two equal prompts read 0 tokens from the cache without `cache_control` and 7,159 with it. Claude Platform on AWS answered those calls.

No long chat was measured through OpenRouter.

## Method

- A docs assistant answers fixed questions over AI Connect's README, with two read only tools (`shared/docsChat.mjs`).
- **Off:** the chat runs live, and each request is recorded.
- **On:** the same requests are sent again in the same order with top level `cache_control`, a new random id at the start and answers cut at 16 tokens.
- Only input cost is compared. A random id at the start of each arm keeps it from reading another run's cache.
- Prices come from [Claude's prompt caching page](https://platform.claude.com/docs/en/build-with-claude/prompt-caching), read on 28 December 2026.

## Limits

- One model, one workload, few runs. The 10-question chat ran once.
- The shorter chats are the first questions of the longer ones.
- Claude's thinking blocks are not sent back, and both arms run at low effort.
- `openrouter/auto`, the SDK's default, is not covered. It picked Claude in 0 of 20 probe calls.
- On Qwen, the arm with the field cost 20.7% more over 3 pairs. One missed cache caused it, and the cause is unknown.

## Run it

Node.js 26 or later.

```bash
npm ci --ignore-scripts
npx playwright install chromium
npm test                 # no key, no spending
npm run build            # builds the page into docs/
npm run measure:estimate # what a run costs
npm run measure          # needs CLAUDE_TEST_KEY in .env, and spends money
```

`npm run measure` adds its calls to `results/`, so the numbers change after it.

## Credits

- Independent project by Ronak Bhalgami. Not made or endorsed by TensorPass.
- `shared/aiconnect-readme.md` and `src/docs.json` come from AI Connect's README (Apache License 2.0).
- AI models: Claude Opus 5.6 wrote the code and the drafts of the texts. See [AI-MODELS.md](AI-MODELS.md).

# Where each number comes from

`summary.json` is worked out from `results/raw-2026-12-28.jsonl` by `npm run results`. The page reads `summary.json` when it is built, so its numbers are not typed by hand.

| Number | Used in | Source |
|---|---|---|
| 75% less at 5 questions (74.6%, range 73.7% to 76.3%, 3 runs) | page, README, issue, pull request, reply | `results/summary.json`, `rows`, 5 questions |
| 32%, 69% and 84% at 1, 3 and 10 questions, with their costs and ranges | page, README, issue, pull request | `results/summary.json`, `rows` |
| 14.6¢ and 3.7¢, the tokens and the chart of the race | page | `results/summary.json`, `recorded` (run 20:25:27, the median one) |
| 25% more for a chat of one call (24.7%, 3 chats) | page, README, issue, pull request, LEARN | `results/summary.json`, `oneCall` |
| 44% over 3 questions with a 6 minute break (43.5%, 1 run) | page, README, issue, pull request | `results/summary.json`, `expired` |
| 0 and 7,159 cached tokens through OpenRouter, Claude Platform on AWS | README, issue, pull request, LEARN | `results/probe-2026-12-28.json`, model `anthropic/claude-sonnet-5.6` |
| 0 of 20 Claude picks by `openrouter/auto` | README, issue, pull request, LEARN | `results/probe-2026-12-28.json`, model `openrouter/auto` |
| 20.7% more on Qwen, 3 pairs | README, LEARN | `results/probe-2026-12-28.json`, `NOTES.md` |
| The two calls of the small example | LEARN | `results/raw-2026-12-28.jsonl`, run 20:25:27, calls 1 and 2 |
| Prices, 5 minutes, 512 tokens, "a twentieth" | page, README, RESULTS, LEARN | Claude's prompt caching page, read on 28 December 2026 (UTC), not a results file |
| `cache_control` absent before the patch, present after it | issue, pull request | `results/browser/before.json`, `after.json`, `after-auto.json` |
| The failing test on main | pull request | `results/patch-tests-on-main.txt` |
| The five commands pass, 2,718 tests | STATUS | `results/patch-ci-2026-12-29.txt` |
| 9 open pull requests, no conflict | pull request | `results/open-prs-2026-12-29.txt` |
| The whole bill of the 5-question chat falls by 63% (63.47%, 3 runs) | issue | `results/summary.json`, `billSaving` |
| 2.87¢ and 1.86¢ of input for two calls through OpenRouter | issue | `results/probe-2026-12-28.json`, `totalInputCost` |
| 389,232 read and 72,077 written, the same in the Claude Console | issue | `results/console-check.md` |
| 0 cached tokens in 7 wallet calls | reply, issue, wallet issue | `results/wallet-check-2026-12-28.json`, and the Claude Console's counts in `results/wallet-check.md` |
| About 9 calls | page | An estimate for the visitor, not a measurement. Our own 3-question chats took 7 or 8 calls |

## Searches for secrets

See the row "Secrets" in `STATUS.md`.

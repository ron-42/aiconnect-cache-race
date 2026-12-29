# AI Wallet check

AI Wallet 0.2.4 in Zen (a Firefox based browser), 28 December 2026 (UTC). AI Connect 0.1.29 from npm. One run of 3 questions on a Claude account, answered by claude-haiku-5-5. Raw file: `wallet-check-2026-12-28.json`.

| Question | Call | Model | Input tokens | Cached | Output |
|---|---|---|---|---|---|
| 1 | 1 | claude-haiku-5-5 | 4,368 | 0 | 181 |
| 1 | 2 | claude-haiku-5-5 | 5,322 | 0 | 54 |
| 1 | 3 | claude-haiku-5-5 | 7,588 | 0 | 241 |
| 2 | 1 | claude-haiku-5-5 | 7,778 | 0 | 128 |
| 2 | 2 | claude-haiku-5-5 | 8,716 | 0 | 63 |
| 2 | 3 | claude-haiku-5-5 | 10,808 | 0 | 340 |
| 3 | 1 | claude-haiku-5-5 | 10,995 | 0 | 448 |

- The wallet reported 0 cached tokens in all 7 calls, over 55,575 input tokens.
- Every call was above 512 tokens, the smallest prompt Claude Haiku 5.5 caches (Claude's docs, read on 28 December 2026).
- The Claude Console shows the calls on the same API key as our own measurement: Claude Haiku 5.5, 28 December, 0.0084 USD (read on 29 December, from a screenshot). So the wallet used the API key account, not a plan.
- That cost fits calls without caching. At Claude's list prices, the 9 calls the page counted in both runs cost 0.0073 USD without caching, 0.0033 USD with a working cache, and 0.0089 USD if every call wrote the cache and none read it. The Console also bills the call the guard stopped, whose tokens we do not know.
- The Console's Caching analytics page (read on 29 December, from a screenshot) shows 72.3K input tokens for Claude Haiku 5.5, all uncached: no cache reads, no cache writes, read ratio 0.0%. This includes both wallet runs. It confirms what the wallet reported.
- An earlier run stopped after 2 calls, when the answer guard blocked a link. It is not used.
- Another version of the wallet, such as the one for Chrome, may behave differently.

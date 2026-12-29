# AI Wallet check

AI Wallet WALLET-VERSION in Zen (a Firefox based browser), 28 December 2026 (UTC). AI Connect 0.1.29 from npm. One run of 3 questions on a Claude account, answered by claude-haiku-5-5. Raw file: `wallet-check-2026-12-28.json`.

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
- These are the counts the wallet gives the page. They are not yet confirmed in the Claude Console.
- An earlier run stopped after 2 calls, when the answer guard blocked a link. It is not used.
- Another version of the wallet, such as the one for Chrome, may behave differently.

# Title

AI Wallet reports no cached tokens on a Claude API key account, so a longer chat pays full price for the same text

# What you are trying to do

I ran a 3-question chat through AI Wallet on my Claude API key account. Each model call sends the whole conversation again, and the visitor's key pays for it. The wallet reported 0 cached tokens in every call, and the Claude Console shows no cache reads or writes for them.

# What you propose

When a Claude API key account answers, the wallet could send Claude's top level field `"cache_control": { "type": "ephemeral" }`. A site needs no change.

# What you checked

AI Wallet 0.2.4 in Zen (a Firefox based browser), AI Connect 0.1.29, 28 December 2026 (UTC), one run:

| Question | Call | Model | Input tokens | Cached | Output |
|---|---|---|---|---|---|
| 1 | 1 | claude-haiku-5-5 | 4,368 | 0 | 181 |
| 1 | 2 | claude-haiku-5-5 | 5,322 | 0 | 54 |
| 1 | 3 | claude-haiku-5-5 | 7,588 | 0 | 241 |
| 2 | 1 | claude-haiku-5-5 | 7,778 | 0 | 128 |
| 2 | 2 | claude-haiku-5-5 | 8,716 | 0 | 63 |
| 2 | 3 | claude-haiku-5-5 | 10,808 | 0 | 340 |
| 3 | 1 | claude-haiku-5-5 | 10,995 | 0 | 448 |

The Claude Console's Caching analytics page shows all of the Claude Haiku 5.5 input on this account as uncached: no reads and no writes.

Claude caches prompts of 512 tokens or more on Claude Haiku 5.5, and every call was longer. I did not test another version of the wallet, or a Claude plan account.

Related: the same question for visitors who sign in with OpenRouter, #ISSUE-NUMBER.

# AI models

Claude Opus 5.6: wrote the check page and drafted this issue

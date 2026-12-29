# The Claude Console against our own records

Read from a screenshot of the Console's Caching analytics page on 29 December 2026. It shows 28 December, all models.

| | Console | Our records |
|---|---|---|
| Cache read | 389,232 | 389,232 (`raw-2026-12-28.jsonl`) |
| Cache write, 5 minutes | 72,077 | 72,077 (`raw-2026-12-28.jsonl`) |
| Uncached | 464,465 | 392,116 for Claude Sonnet 5.6 (`raw-2026-12-28.jsonl`) |

The other 72,349 uncached tokens match the 72.3K the Console lists for Claude Haiku 5.5, which are the AI Wallet runs. For Claude Haiku 5.5 it shows no cache reads and no cache writes.

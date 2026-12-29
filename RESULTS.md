# Prompt caching on Claude in AI Connect chats

`claude-sonnet-5-6` on Claude's API directly, 2026-12-28 (UTC). AI Connect 0.1.29 from npm, built from commit `24311fbb32c3eb40ed950b17cacc3278eb0309df`. 102 calls, $1.1272 spent.

Each cell is the median of the repeats, with the range in brackets. "Off" sends no cache field, as the SDK does today for a visitor signed in with OpenRouter. "On" sends the same requests with the field.

| Questions | Repeats | Input tokens | Read from cache | Written to cache | Input cost, off | Input cost, on | Input saving | Whole bill saving |
|---|---|---|---|---|---|---|---|---|
| 1 | 3 | 7,637 (7,616 to 10,813) | 3,651 (3,636 to 6,717) | 3,975 (3,963 to 4,078) | $0.0153 ($0.0152 to $0.0216) | $0.0103 ($0.0103 to $0.0109) | 32.5% (32.4% to 49.7%) | 23.7% (23.5% to 38.6%) |
| 3 | 3 | 41,698 (36,151 to 41,747) | 32,740 (28,126 to 32,743) | 8,928 (7,987 to 8,958) | $0.0834 ($0.0723 to $0.0835) | $0.0256 ($0.0228 to $0.0257) | 69.2% (68.4% to 69.3%) | 57.7% (55.6% to 57.7%) |
| 5 | 3 | 73,020 (64,469 to 84,188) | 60,549 (52,983 to 71,074) | 12,406 (11,432 to 13,068) | $0.1460 ($0.1289 to $0.1684) | $0.0371 ($0.0339 to $0.0398) | 74.6% (73.7% to 76.3%) | 63.5% (61.7% to 66.6%) |
| 10 | 1 | 254,440 | 230,380 | 23,977 | $0.5089 | $0.0831 | 83.7% | 76.2% |

The whole bill counts the answers too, which caching does not make cheaper.

## A live chat with caching on

3 questions through the SDK's loop, start to end, with the field in every call: 33,481 input tokens, 24,692 read from the cache, $0.0244 of input.

## Where caching loses

- A chat that ends after one call: 24.7% (24.6% to 24.8%) more input cost, measured on the first call of 3 chats. A cache write costs 1.25x the input price, and nothing reads it back.
- One question here takes several calls, so it already saves: 32.5% (32.4% to 49.7%).
- A gap of 6 minutes before question 3: the input saving over 3 questions is 43.5%. The cache lives 5 minutes, so it is written again after the gap.
- A prompt under 512 tokens is not cached at all on this model.

## Limits

- One model, one workload (a docs assistant with two tools over AI Connect's README), few runs.
- Claude's API directly, not OpenRouter. The Gate 1 probe (`results/probe-2026-12-28.json`) shows separately that the field works through OpenRouter on Claude.
- The shorter chats are the first questions of the longer ones, not separate chats.
- The ON arm sends the requests of the OFF arm again, right after it, with answers cut at 16 tokens. Its input cost is real. Its answers are not used.
- Both arms run at low effort, and Claude's thinking blocks are not sent back, so a real chat can carry more input.
- Failed calls: 0.

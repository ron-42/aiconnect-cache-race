# Title

A visitor who signs in with OpenRouter and chats on a Claude model pays full price for the whole conversation on every call

# What you are trying to do

I built a docs assistant on AI Connect, with a search tool and a page reading tool, to see what a longer chat costs the visitor who pays for it.

Each model call sends the whole conversation again: the instructions, the tools, the earlier questions, the tool results and the answers. One question often takes several calls, because each tool result starts another one. Claude can read the repeated part from a cache for a small part of the input price, but only when the request asks for it.

AI Connect does not ask. On a site that sets `openRouterModel` to a Claude model, a visitor who signs in with OpenRouter pays the full input price for the same text on every call, from their own credit. The site cannot fix this, because AI Connect writes the request and has no option for it.

**Who meets it:** visitors without the wallet, on sites that chose a Claude model. A site that keeps the default, `openrouter/auto`, is not covered: it picked Claude in 0 of my 20 test calls.

# What you propose

When the model id starts with `anthropic/` or `~anthropic/`, add OpenRouter's top level field to each chat request:

```json
"cache_control": { "type": "ephemeral" }
```

[OpenRouter's caching page](https://openrouter.ai/docs/guides/best-practices/prompt-caching) calls this automatic caching. It puts the cache point on the last block that can be cached, moves it forward as the conversation grows, and is described as "best for multi-turn conversations".

**The code a site writes stays the same:**

```ts
new AiConnect({ openRouterModel: 'anthropic/claude-sonnet-5.6' });
```

- **Public API:** nothing is added or changed. I propose no option, since normal behaviour should need none.
- **What stays the same:** the requests of other OpenRouter models, the TensorPass plan and the free answers.
- **Where:** `openRouterAccount.ts` decides from the model id, and `openAiCompatibleSession.ts` adds the field to the body.

**The cost of this change:** writing the cache costs 1.25 times the input price. A chat that ends after a single model call therefore costs more, 25% more input in my test. From the second call within 5 minutes, caching already costs less.

I have a small patch with tests ready, and will send it if you accept this.

# What you checked

**1. The request today.** Version 0.1.30, main at `79b2bab`, 29 December 2026. This script needs no key and calls no provider. Run it from the repository root with Node.js 26:

```bash
node --input-type=module <<'EOF'
import { openRouterAccount } from './packages/core/src/webAccounts/openRouterAccount.ts';
import { WebAccountStore } from './packages/core/src/webAccounts/webAccountStore.ts';

const store = new WebAccountStore(null);
store.save({ account: 'openrouter', key: 'no-key-needed' });
const fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  console.log(body.model, '| messages:', body.messages.length, '| cache_control:', body.cache_control ?? 'absent');
  return new Response('data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
};
const session = openRouterAccount('anthropic/claude-sonnet-5.6', { fetch }).session(store, () => {});
const messages = [{ role: 'user', content: 'Hello' }];
messages.push((await session.chat({ messages })).message, { role: 'user', content: 'And now?' });
await session.chat({ messages });
EOF
```

It prints:

```
anthropic/claude-sonnet-5.6 | messages: 1 | cache_control: absent
anthropic/claude-sonnet-5.6 | messages: 3 | cache_control: absent
```

I also saw it in the demo in Chromium 161, on main at `d7b0f1e`, with the answers simulated: the field is absent from both requests of a chat.

**2. The field works through OpenRouter.** On 28 December 2026 I sent one prompt twice without the field, and twice with it, to `anthropic/claude-sonnet-5.6`. Claude Platform on AWS answered all four calls:

| | Input tokens, 2 calls | Written to cache | Read from cache | Input cost |
|---|---|---|---|---|
| Without the field | 14,332 | 0 | 0 | 2.87¢ |
| With the field | 14,326 | 7,159 | 7,159 | 1.86¢ |

`~anthropic/claude-sonnet-latest` gave the same picture.

**3. What whole chats cost on Claude's own API.** I ran the chats with my own Claude API key: 102 calls to Claude Sonnet 5.6, none failed, with the loop and guard of AI Connect 0.1.29. The field is the same one, and Claude's API reports the cache reads and writes itself. Median of the runs, with the range in brackets:

| Questions | Runs | Input cost now | With caching | Saving on input |
|---|---|---|---|---|
| 1 | 3 | 1.5¢ | 1.0¢ | 32% (32% to 50%) |
| 3 | 3 | 8.3¢ | 2.6¢ | 69% (68% to 69%) |
| 5 | 3 | 14.6¢ | 3.7¢ | 75% (74% to 76%) |
| 10 | 1 | 50.9¢ | 8.3¢ | 84% |

The Claude Console shows the same totals as my records for these calls: 389,232 tokens read from the cache and 72,077 written.

Answers are not cheaper, so the whole bill of the 5-question chat falls by 63%, not 75%. The cache lives 5 minutes: with a 6 minute break before question 3, the saving over 3 questions was 44%.

**What this does not show:** I tested one model and one kind of chat, with few runs. The whole chats ran on Claude's API, not through OpenRouter, where my credit ran out after the test in point 2.

[Page with the recorded run](https://ron-42.github.io/aiconnect-cache-race/), [code, method and raw results](https://github.com/ron-42/aiconnect-cache-race).

**4. Related work.** I found no issue or pull request that asks for this. The closest are:

- #1429 and #1430: cache writes in the usage of an Anthropic answer.
- #1572: shows the visitor what a question cost.

AI Wallet does not cache on a Claude API key either. In one 3-question chat, AI Wallet 0.2.4 reported 0 cached tokens in all 7 calls, and the Claude Console shows no cache reads or writes for them. The wallet's code is not in this repository, so I will describe that in its own issue.

# AI models

Claude Opus 5.6: ran the measurements, wrote the script and the patch, and drafted this issue

# Guards

- [ ] This report is not about the question guard or the answer guard.

# Checks

- [ ] I searched the open and closed issues and pull requests, and I link any that are related above.
- [ ] I can send the pull request once a maintainer accepts the proposal.

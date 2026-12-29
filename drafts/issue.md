# Title

A visitor who signs in with OpenRouter and chats on a Claude model pays full price for the whole conversation on every call

# What you are trying to do

I tested what a longer chat costs. The visitor pays, from their OpenRouter credit. Each model call sends the whole conversation again, and Claude caches a prompt only when the request asks for it. AI Connect does not ask, so on a site that sets `openRouterModel` to a Claude model, visitors pay full price for the same text many times.

# What you propose

Send OpenRouter's top level field when the model id starts with `anthropic/` or `~anthropic/`:

```json
"cache_control": { "type": "ephemeral" }
```

No new code for a site, and no public API change. The TensorPass plan, the free answers and other models keep the same request. This does not cover `openrouter/auto`, the default, which picked Claude in 0 of 20 probe calls.

# What you checked

Main at `d7b0f1e`, 29 December 2026. This needs no key. Run it from the repository root with Node.js 26:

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

Through OpenRouter on Claude Sonnet 5.6, I sent one prompt twice. Without the field, the second call read 0 tokens from the cache. With it, 7,159.

My OpenRouter credit ran out, so I measured whole chats on Claude's API directly, with AI Connect 0.1.29's loop and guard and two tools:

| Questions | Runs | Input cost now | With caching | Saving |
|---|---|---|---|---|
| 1 | 3 | 1.5¢ | 1.0¢ | 32% (32% to 50%) |
| 3 | 3 | 8.3¢ | 2.6¢ | 69% (68% to 69%) |
| 5 | 3 | 14.6¢ | 3.7¢ | 75% (74% to 76%) |
| 10 | 1 | 50.9¢ | 8.3¢ | 84% |

Caching costs more when a chat ends after one call: 25% more input. The cache lives 5 minutes: with a 6 minute break before question 3, the saving over 3 questions was 44%.

One model, one workload, few runs. [Page](https://ron-42.github.io/aiconnect-cache-race/), [method and raw results](https://github.com/ron-42/aiconnect-cache-race).

Related: #1042 (long OpenRouter chats), #1430 (cache writes in an Anthropic answer's usage), #1572 (what a question cost).

# AI models

Claude Opus 5.6: ran the measurements, wrote the script and drafted this issue

# Guards

(Tick the box.)

# Checks

(Search the issues yourself, then tick both.)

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

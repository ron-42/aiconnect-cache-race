// The visitor's own check: three fixed questions through AI Connect's loop and guard on the account they connected,
// and a verdict that never says more than the token counts show.

import { createChatGuard, runConversation } from '@tensorpass/aiconnect';
import type { ProviderSession } from '@tensorpass/aiconnect';
import docs from './docs.json';

export const QUESTIONS = [
  'How do I add AI Connect to a React site?',
  'How do I give it my own tools?',
  'Which of those steps need a server?',
];

export interface Call {
  question: number;
  model: string;
  input: number | null;
  cached: number | null;
  output: number | null;
}

const guide = docs.slice(0, 4).map((page) => `${page.title}\n${page.text}`).join('\n\n').slice(0, 9000);
// The answer guard stops a link to any host the site did not allow, so the hosts of the docs are allowed.
const LINK_HOSTS = [...new Set(docs.flatMap((page) => [...page.text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((match) => match[1].toLowerCase())))];
const words = (text: string) => text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];

function search(query: unknown) {
  const asked = new Set(words(String(query ?? '')));
  return docs
    .map((page) => ({ page, score: words(`${page.title} ${page.title} ${page.title} ${page.text}`).filter((word) => asked.has(word)).length }))
    .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, 8)
    .map(({ page }) => ({ id: page.id, title: page.title, start: page.text.slice(0, 200) }));
}

const oneText = (name: string) => ({ type: 'object', properties: { [name]: { type: 'string' } }, required: [name] });
const tools = {
  listTools: async () => [
    { name: 'search_docs', description: 'Search the AI Connect docs. Returns up to 8 matching pages with their id.', inputSchema: oneText('query') },
    { name: 'read_page', description: 'Read one docs page by the id search_docs returned.', inputSchema: oneText('id') },
  ],
  callTool: async (name: string, args: Record<string, unknown>) => (name === 'search_docs'
    ? JSON.stringify(search(args.query))
    : JSON.stringify(docs.find((page) => page.id === args.id) ?? { error: 'no page has this id' })),
};

// Runs the check and hands over each call as it ends. It throws when a call fails.
export async function runCheck(session: ProviderSession, onCall: (call: Call) => void, signal: AbortSignal) {
  let question = 0;
  const counted: ProviderSession = {
    ...session,
    chat: async (request) => {
      const answer = await session.chat({ ...request, options: { ...request.options, maxTokens: 800 } });
      const { usage } = answer;
      onCall({
        question, model: answer.model || session.model || 'not named',
        input: usage?.inputTokens ?? null, cached: usage?.cachedInputTokens ?? null, output: usage?.outputTokens ?? null,
      });
      return answer;
    },
  };
  // A new id at the start of each run, so no run reads a cache an earlier run wrote.
  let messages: Parameters<typeof runConversation>[0]['messages'] = [{
    role: 'system',
    content: `Run ${crypto.randomUUID()}. You answer questions about AI Connect in under 80 words. Search the docs, read one page, then answer. Write no links.\n\nSite guide:\n${guide}`,
  }];
  const guard = createChatGuard({ allowedLinkHosts: LINK_HOSTS });
  for (const text of QUESTIONS) {
    question += 1;
    const asked = { role: 'user' as const, content: text };
    const added = await runConversation({ session: counted, tools, guard, messages: [...messages, asked], signal });
    messages = [...messages, asked, ...added];
  }
}

export interface Verdict { title: string; text: string }

// The smallest prompt some models cache is 1,024 tokens or more, so a short run proves nothing.
const ENOUGH_TOKENS = 1024;

export function verdictOf(calls: Call[], failure: string | null): Verdict {
  if (failure !== null) {
    return { title: 'The run stopped early', text: `${failure} The calls above are not enough for a verdict.` };
  }
  if (!calls.length || calls.some(({ input, cached }) => input === null || cached === null)) {
    return { title: 'No token counts', text: 'At least one call came back without token counts, so this page cannot tell. Your provider\'s own usage page can.' };
  }
  const input = calls.reduce((total, call) => total + call.input!, 0);
  const cached = calls.reduce((total, call) => total + call.cached!, 0);
  const models = new Set(calls.map(({ model }) => model));
  const several = models.size > 1 ? ' More than one model answered, and models do not share a cache.' : '';
  if (cached > 0) {
    return { title: 'Yes, in this run', text: `Your account reported ${cached.toLocaleString('en-US')} of ${input.toLocaleString('en-US')} input tokens read from the cache.${several}` };
  }
  if (Math.max(...calls.map((call) => call.input!)) < ENOUGH_TOKENS) {
    return { title: 'Too short to tell', text: 'Every call carried under 1,024 input tokens, which many models never cache.' };
  }
  return { title: 'Not in this run', text: `Your account reported 0 of ${input.toLocaleString('en-US')} input tokens read from the cache. Your provider's own usage page has the final word.${several}` };
}

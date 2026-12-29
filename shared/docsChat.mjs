// The chat every measurement runs, in Node.js and in a browser: a docs assistant over AI Connect's README, with two
// read only tools and ten fixed visitor questions. It imports nothing, so the caller passes the SDK's own functions.

const MATCHES = 8;
const SNIPPET_CHARACTERS = 220;
export const PAGE_CHARACTERS = 8000;

// Questions 3, 5, 7, 9 and 10 need an earlier answer.
export const QUESTIONS = [
  'What is AI Connect, and who pays for the AI answers on my site?',
  'How do I add it to a React app? Show the shortest working setup.',
  'Which packages did that setup use, and what does each one do?',
  'What does a visitor see when they do not have AI Wallet?',
  'For the visitors you just described, where is their sign in kept, and what are the risks?',
  'How do I give the chat tools from my own site?',
  'Can the tools you just described return images, and what are the limits?',
  'How does tool approval work before a tool changes data?',
  'Which of those approval steps would you use for a shop where the chat can cancel an order, and why?',
  'Turn what we covered so far into a short setup checklist.',
];

export const instructionsFor = (nonce) => [
  `Session ${nonce}.`,
  'You are the documentation assistant of AI Connect, an SDK that puts AI chat on websites.',
  'Before you answer a question about the SDK, find the facts with search_docs, then read the best page with'
    + ' read_page. Use what earlier results in this conversation already say instead of reading a page twice.',
  'Answer in at most 150 words, plus code when the visitor asks for it. Write no link that is not in the docs.',
].join('\n');

export const GUARD_POLICY = {
  allowedLinkHosts: ['tensorpass.app', 'github.com', 'www.npmjs.com', 'openrouter.ai', 'shop.example', 'localhost'],
};

const slugOf = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// One page per heading. A `#` inside a code block is a comment there, not a heading.
export function pagesOf(markdown) {
  const pages = [];
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
    }
    const title = fenced ? null : /^#{1,4} (.+)$/.exec(line)?.[1];
    if (title) {
      pages.push({ id: slugOf(title), title, text: '' });
    }
    if (pages.length) {
      pages.at(-1).text += `${line}\n`;
    }
  }
  return pages;
}

const wordsOf = (text) => text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];

function snippetOf(text, words) {
  const flat = text.replace(/\s+/g, ' ');
  const at = Math.min(...words.map((word) => flat.toLowerCase().indexOf(word)).filter((index) => index >= 0));
  const start = Number.isFinite(at) ? Math.max(0, at - 60) : 0;
  return flat.slice(start, start + SNIPPET_CHARACTERS);
}

function searchPages(pages, query) {
  const words = [...new Set(wordsOf(query))];
  const score = (page) => {
    const [title, body] = [wordsOf(page.title), wordsOf(page.text)];
    return words.reduce((total, word) => (
      total + (title.includes(word) ? 5 : 0) + Math.log1p(body.filter((other) => other === word).length)
    ), 0);
  };
  return pages.map((page) => ({ page, points: score(page) })).filter(({ points }) => points > 0)
    .sort((a, b) => b.points - a.points).slice(0, MATCHES)
    .map(({ page }) => ({ page: page.id, title: page.title, text: snippetOf(page.text, words) }));
}

const textInput = (name, description) => ({
  type: 'object', properties: { [name]: { type: 'string', description } }, required: [name],
  additionalProperties: false,
});

// The SDK's `ToolSource`, answered from the README in memory.
export function docsTools(markdown) {
  const pages = pagesOf(markdown);
  return {
    listTools: async () => [
      {
        name: 'search_docs', description: `Searches the documentation. Returns up to ${MATCHES} short matches.`,
        annotations: { readOnlyHint: true }, inputSchema: textInput('query', 'Words to look for'),
      },
      {
        name: 'read_page', description: 'Reads one page of the documentation, by the page id of a search match.',
        annotations: { readOnlyHint: true }, inputSchema: textInput('page', 'A page id from search_docs'),
      },
    ],
    callTool: async (name, args) => {
      if (name === 'search_docs') {
        return JSON.stringify(searchPages(pages, String(args.query ?? '')));
      }
      const page = pages.find(({ id }) => id === args.page);
      return page ? page.text.slice(0, PAGE_CHARACTERS) : `No page has the id ${String(args.page)}`;
    },
  };
}

// Asks the questions one after another in one conversation, as a visitor does. It stops at the first question that
// fails, and gives what was answered until then.
export async function runChat({
  sdk, session, tools, nonce, questions, beforeQuestion = async () => undefined, onText, onAnswer = () => undefined,
}) {
  const guard = sdk.createChatGuard(GUARD_POLICY);
  const messages = [{ role: 'system', content: instructionsFor(nonce) }];
  for (const [index, question] of questions.entries()) {
    await beforeQuestion(index + 1);
    messages.push({ role: 'user', content: question });
    try {
      messages.push(...await sdk.runConversation({ session, messages: [...messages], tools, guard, onText }));
    } catch (failure) {
      return { messages, answered: index, error: failure instanceof Error ? failure.message : String(failure) };
    }
    onAnswer(index + 1, messages.at(-1).content);
  }
  return { messages, answered: questions.length, error: null };
}

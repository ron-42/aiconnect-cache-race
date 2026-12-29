// The page of the wallet check: the measurement's chat through AI Wallet, with the token counts of each call. The
// wallet calls the provider itself, so these counts are all a page can see of its caching.

import { AiConnect, createChatGuard, runConversation } from '@aiconnect-core';
import readme from '@aiconnect-readme?raw';
import { docsTools, QUESTIONS, runChat } from '../shared/docsChat.mjs';

const find = (id) => document.getElementById(id);
const ai = new AiConnect();
const WANTED = /claude-sonnet-5\.6/i;

// The page runs on OpenRouter with the measured model only, so a plan account is never used by mistake.
function usable(state) {
  return state.status === 'connected' && !state.account
    && /openrouter/i.test(state.providerName) && WANTED.test((state.model ?? '').replaceAll(' ', '-'));
}

function show(state) {
  const account = state.status === 'connected' ? `: ${state.providerName}, ${state.model ?? 'no model named'}` : '';
  const advice = state.status === 'connected' && !usable(state)
    ? '. In the wallet, pick your OpenRouter account with the model anthropic/claude-sonnet-5.6.' : '';
  find('state').textContent = `Wallet state: ${state.status}${account}${advice}`;
  find('run').disabled = !usable(state);
}

ai.subscribe(show);
show(ai.state);
find('connect').addEventListener('click', () => void ai.connect());

function row(cells) {
  const line = document.createElement('tr');
  line.append(...cells.map((cell) => Object.assign(document.createElement('td'), { textContent: String(cell) })));
  find('calls').append(line);
}

function say(text) {
  find('chat').append(document.createTextNode(text));
}

find('run').addEventListener('click', async () => {
  const state = ai.state;
  if (!usable(state)) {
    return;
  }
  find('run').disabled = true;
  find('connect').disabled = true;
  const calls = [];
  let question = 0;
  const session = {
    ...state.session,
    chat: async (request) => {
      const at = new Date().toISOString();
      const response = await state.session.chat(request);
      const usage = response.usage ?? null;
      calls.push({ at, question, call: calls.length + 1, model: response.model, usage });
      const count = (name) => usage?.[name] ?? 'missing';
      row([question, calls.length, response.model, count('inputTokens'), count('cachedInputTokens'),
        count('outputTokens')]);
      return response;
    },
  };
  const chat = await runChat({
    sdk: { createChatGuard, runConversation }, session, tools: docsTools(readme), nonce: crypto.randomUUID(),
    questions: QUESTIONS.slice(0, 5),
    beforeQuestion: async (number) => {
      question = number;
      say(`\n\nVisitor: ${QUESTIONS[number - 1]}\n\n`);
    },
    onText: say,
  });
  const saved = await fetch('/save', { method: 'POST', body: JSON.stringify({
    providerName: state.providerName, model: state.model, walletHost: ai.walletHost ?? null,
    answered: chat.answered, error: chat.error, calls,
  }) });
  const counted = calls.filter(({ usage }) => usage).length;
  find('state').textContent = `${chat.error ? `Stopped: ${chat.error}. ` : 'Done. '}${counted} of ${calls.length}`
    + ` calls came with token counts. ${saved.ok ? `Saved ${await saved.text()}` : 'The results were not saved'}.`;
});

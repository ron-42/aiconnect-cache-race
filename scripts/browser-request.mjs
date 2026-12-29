// What AI Connect's own demo sends to OpenRouter from a real browser, with no spending: Playwright runs the demo,
// answers OpenRouter's address with a made up answer, and saves the body of each chat request.
//
//   node scripts/browser-request.mjs --label before --model anthropic/claude-sonnet-5.6
//
// The answers are simulated. The requests are the ones the SDK's built code really makes.
// The demo has no setting for the OpenRouter model, so the script adds `openRouterModel` to the demo's client as the
// page loads. The checkout itself is not edited.

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values } = parseArgs({ options: {
  label: { type: 'string' }, model: { type: 'string', default: 'anthropic/claude-sonnet-5.6' },
} });
const root = path.resolve(import.meta.dirname, '..');
const checkout = path.resolve(root, process.env.AICONNECT_DIR ?? '../aiconnect');
const PORT = 4625;
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const answerOf = (text) => `data: ${JSON.stringify({ model: 'simulated', choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`;

const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
  cwd: path.join(checkout, 'apps/demo'), stdio: ['ignore', 'pipe', 'inherit'], detached: true,
});
process.on('exit', () => {
  try {
    process.kill(-server.pid);
  } catch {
    // The demo's server has already ended.
  }
});
await new Promise((resolve, reject) => {
  server.stdout.on('data', (data) => String(data).includes('Local') && resolve());
  server.on('exit', () => reject(new Error('The demo did not start')));
});

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const bodies = [];
  await page.route('**/src/main.tsx*', async (route) => {
    const response = await route.fetch();
    const code = await response.text();
    const changed = code.replace(/signInCallback: ["']\/callback\.html["']/, (found) => `${found}, openRouterModel: ${JSON.stringify(values.model)}`);
    if (changed === code) throw new Error('The demo changed: openRouterModel could not be set');
    await route.fulfill({ response, body: changed });
  });
  await page.route('https://openrouter.ai/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (!request.url().endsWith('/chat/completions')) return route.fulfill({ status: 404, headers: CORS, json: {} });
    bodies.push(request.postDataJSON());
    return route.fulfill({ headers: { ...CORS, 'content-type': 'text/event-stream' }, body: answerOf(`Simulated answer ${bodies.length}.`) });
  });
  await page.addInitScript(() => localStorage.setItem('aiconnect:web-account', JSON.stringify({ account: 'openrouter', key: 'played' })));
  await page.goto(`http://localhost:${PORT}/?module=inline`);
  for (const [index, question] of ['A calm book for the evening?', 'And a shorter one?'].entries()) {
    await page.locator('.aic-field-input').fill(question);
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByText(`Simulated answer ${index + 1}.`).waitFor();
    // The view keeps an answer open a moment after its last word.
    await page.waitForTimeout(500);
  }
  mkdirSync(path.join(root, 'results/browser'), { recursive: true });
  const file = `results/browser/${values.label}.json`;
  writeFileSync(path.join(root, file), `${JSON.stringify({
    note: 'The requests are real, from the demo in Chromium. The answers were simulated, so nothing was billed.',
    at: new Date().toISOString(), aiconnectCommit: git('rev-parse', 'HEAD'),
    changedFiles: git('diff', '--name-only', 'HEAD').split('\n').filter(Boolean),
    chromium: browser.version(), model: values.model, requests: bodies,
  }, null, 2)}\n`);
  await page.screenshot({ path: path.join(root, `results/browser/${values.label}.png`) });
  console.log(file, bodies.map((body) => ({ model: body.model, messages: body.messages.length, cache_control: body.cache_control ?? 'absent' })));
} finally {
  await browser.close();
}
process.exit();

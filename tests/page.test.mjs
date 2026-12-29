// The built page in Chromium, served from a subfolder as GitHub Pages does, with a simulated AI Wallet. No AI account
// is used. Set SHOTS to a folder to keep a screenshot of each state.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { chromium } from 'playwright';

const DOCS = path.resolve(import.meta.dirname, '../docs');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const summary = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../results/summary.json'), 'utf8'));
const saving = Math.round(summary.rows.find(({ questions }) => questions === 5).inputSaving.median * 100);

let server;
let browser;
let address;

before(async () => {
  server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const file = pathname.startsWith('/race/') ? path.join(DOCS, pathname.slice(6) || 'index.html') : null;
    try {
      response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, 'localhost', resolve));
  address = `http://localhost:${server.address().port}/race/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

// A wallet connected to a Claude account. Each question takes one search and one answer. `kind` is what it reports.
function simulatedWallet(kind) {
  let connected = false;
  let calls = 0;
  const link = () => (connected ? { connected: true, providerName: 'Claude', model: 'claude-haiku-5-5' } : { connected: false });
  window.aiwallet = {
    isAIWallet: true,
    onLink: () => () => undefined,
    request: async (method, params) => {
      if (method === 'connect') {
        connected = true;
      }
      if (method !== 'chat') {
        return link();
      }
      calls += 1;
      if (kind === 'fails' && calls === 3) {
        throw Object.assign(new Error('Simulated failure'), { status: 500 });
      }
      const asks = params.messages.at(-1).role === 'user';
      const inputTokens = 3000 + calls * 900;
      return {
        message: asks
          ? { role: 'assistant', content: '', toolCalls: [{ id: `call_${calls}`, name: 'search_docs', arguments: { query: 'react' } }] }
          : { role: 'assistant', content: 'A simulated answer. See [the docs](https://tensorpass.app/docs).' },
        finishReason: asks ? 'toolCalls' : 'stop', model: 'claude-haiku-5-5',
        usage: kind === 'missing' ? undefined : { inputTokens, outputTokens: 40, cachedInputTokens: kind === 'on' && calls > 1 ? inputTokens - 900 : 0 },
      };
    },
  };
}

async function open({ wallet, width = 1100, dark = false, reduced = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: dark ? 'dark' : 'light', reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const problems = [];
  const outside = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('request', (request) => !request.url().startsWith(address) && !request.url().startsWith('data:') && outside.push(request.url()));
  if (wallet) {
    await page.addInitScript(simulatedWallet, wallet);
  }
  await page.goto(address);
  return { page, problems, outside };
}

const shot = async (page, name) => {
  if (process.env.SHOTS) {
    await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true });
  }
};

describe('the page', { concurrency: true }, () => {
  test('the headline carries the measured saving, and the race plays from the start to the same totals', async () => {
    const { page, problems, outside } = await open();
    await page.getByRole('heading', { level: 1, name: `costs ${saving}% less` }).waitFor();
    await page.getByText('After question 5 of 5').waitFor();
    const last = [await page.getByTestId('off-cost').textContent(), await page.getByTestId('on-cost').textContent()];
    await shot(page, 'race');
    await page.getByRole('button', { name: 'Play the recorded run' }).click();
    await page.getByText('After question 1 of 5').waitFor();
    assert.notEqual(await page.getByTestId('off-cost').textContent(), last[0]);
    await page.getByText('After question 5 of 5').waitFor();
    assert.deepEqual([await page.getByTestId('off-cost').textContent(), await page.getByTestId('on-cost').textContent()], last);
    assert.deepEqual(problems, []);
    assert.deepEqual(outside, []);
  });

  test('no wallet: the page says so and offers the wallet and OpenRouter', async () => {
    const { page, problems } = await open();
    await page.getByText('AI Wallet was not found in this browser.').waitFor();
    await page.getByRole('link', { name: 'Get AI Wallet' }).waitFor();
    await page.getByRole('button', { name: 'Sign in with OpenRouter' }).waitFor();
    assert.deepEqual(problems, []);
  });

  const outcomes = { on: 'Yes, in this run', off: 'Not in this run', missing: 'No token counts', fails: 'The run stopped early' };
  for (const [wallet, title] of Object.entries(outcomes)) {
    test(`simulated wallet "${wallet}" ends in "${title}"`, async () => {
      const { page, problems, outside } = await open({ wallet });
      await page.getByRole('button', { name: 'Connect AI Wallet' }).click();
      await page.getByRole('button', { name: 'Run the check on my account' }).click();
      await page.getByRole('heading', { name: title }).waitFor();
      assert.equal(await page.locator('.outcome tbody tr').count(), wallet === 'fails' ? 2 : 6);
      await shot(page, `check-${wallet}`);
      assert.deepEqual(problems, []);
      assert.deepEqual(outside, []);
    });
  }

  for (const [width, dark] of [[360, false], [360, true], [1100, true]]) {
    test(`${width} px wide, ${dark ? 'dark' : 'light'}: nothing scrolls sideways`, async () => {
      const { page, problems } = await open({ width, dark, wallet: 'on' });
      await page.getByRole('button', { name: 'Connect AI Wallet' }).click();
      await page.getByRole('button', { name: 'Run the check on my account' }).click();
      await page.getByRole('heading', { name: outcomes.on }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await shot(page, `${width}-${dark ? 'dark' : 'light'}`);
      assert.deepEqual(problems, []);
    });
  }

  test('the keyboard reaches the race, the chart and the check, with reduced motion', async () => {
    const { page, problems } = await open({ reduced: true });
    await page.getByRole('button', { name: 'Sign in with OpenRouter' }).waitFor();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Play the recorded run');
    await page.keyboard.press('Tab');
    await page.getByText('After question 5', { exact: true }).waitFor();
    await page.keyboard.press('ArrowLeft');
    await page.getByText('After question 4', { exact: true }).waitFor();
    await shot(page, 'keyboard');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Get AI Wallet');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.cost')).transitionDuration), '0s');
    assert.deepEqual(problems, []);
  });
});

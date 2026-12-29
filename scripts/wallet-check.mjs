// Serves the wallet check on this computer only, from the pinned SDK source, and saves what the page logs.
//
//   node scripts/wallet-check.mjs, then open the address it prints in the browser that has AI Wallet

import { existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { pinnedCheckout } from './lib/pinned.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 4610;
const LONGEST_SAVE = 1_000_000;
const { dir, commit } = pinnedCheckout();
// Vite comes with the checkout, so this repository installs nothing for a page used once.
const vitePath = createRequire(path.join(dir, 'package.json')).resolve('vite/package.json');
const { createServer } = await import(pathToFileURL(path.join(path.dirname(vitePath), 'dist/node/index.js')));

function freshFile() {
  const date = new Date().toISOString().slice(0, 10);
  for (let count = 1; ; count += 1) {
    const file = path.join(ROOT, 'results', `wallet-${date}${count > 1 ? `-${count}` : ''}.json`);
    if (!existsSync(file)) {
      return file;
    }
  }
}

const saver = {
  name: 'save-results',
  configureServer(server) {
    server.middlewares.use('/save', async (request, response) => {
      // Only the page itself may write a file, not another site open in the same browser.
      if (request.method !== 'POST' || request.headers.origin !== `http://localhost:${PORT}`) {
        response.writeHead(403).end();
        return;
      }
      let text = '';
      for await (const chunk of request) {
        text += chunk;
        if (text.length > LONGEST_SAVE) {
          response.writeHead(413).end();
          return;
        }
      }
      try {
        const file = freshFile();
        const saved = { aiconnectCommit: commit, savedAt: new Date().toISOString(), ...JSON.parse(text) };
        writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
        response.end(path.relative(ROOT, file));
      } catch {
        response.writeHead(400).end();
      }
    });
  },
};

const server = await createServer({
  configFile: false,
  root: path.join(ROOT, 'wallet-check'),
  cacheDir: path.join(ROOT, 'node_modules/.vite-wallet-check'),
  plugins: [saver],
  appType: 'mpa',
  // Patterns, since a plain alias does not match an import that ends in `?raw`.
  resolve: { alias: [
    { find: /^@aiconnect-core$/, replacement: path.join(dir, 'packages/core/src/index.ts') },
    { find: /^@aiconnect-readme/, replacement: path.join(dir, 'README.md') },
  ] },
  server: { host: 'localhost', port: PORT, strictPort: true, fs: { allow: [ROOT, dir], deny: ['.env', '.env.*'] } },
});
await server.listen();
console.log(`Wallet check on http://localhost:${PORT}, SDK commit ${commit}. Stop it with Ctrl+C.`);

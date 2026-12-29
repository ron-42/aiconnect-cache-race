// The AI Connect checkout every measurement runs on. It must sit on the pinned commit with no local edits, so the
// SHA written in a results file is the code that really ran.

import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const PINNED_COMMIT = '24311fbb32c3eb40ed950b17cacc3278eb0309df';

const ROOT = path.resolve(import.meta.dirname, '../..');

export function pinnedCheckout(dir = process.env.AICONNECT_DIR ?? '../aiconnect') {
  const checkout = path.resolve(ROOT, dir);
  const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
  const commit = git('rev-parse', 'HEAD');
  if (commit !== PINNED_COMMIT) {
    throw new Error(`${checkout} is on ${commit}, but measurements are pinned to ${PINNED_COMMIT}`);
  }
  if (git('status', '--porcelain')) {
    throw new Error(`${checkout} has local edits, so its commit does not name the code that would run`);
  }
  return { dir: checkout, commit };
}

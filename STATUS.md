# Status, 29 December 2026

| Step | State |
|---|---|
| 3 Key and wallet moment | Key: done. Wallet check: done, 7 calls, 0 cached tokens (`results/wallet-check.md`). AI Wallet 0.2.4. The Claude Console shows the calls on the API key, at a cost that fits no caching. Its own cache counts were not looked at |
| 4.1 Patch | Done. Branch `openrouter-prompt-cache`, one local commit on `upstream/main` `d7b0f1e`. The five commands pass, 2,718 tests |
| 4.1 Browser proof | Done. Real requests, simulated answers, in `results/browser/` |
| 4.1 Conflicts | Done. 9 open pull requests touch the same files, and none conflicts |
| 4.2 Measurement | Done. 102 calls, 1.13 USD of the 2.00 USD limit, no failed call |
| 4.3 Race page | Done. Built in `docs/`. Tested in Chromium with a simulated wallet. The same check ran with the real wallet on the separate `wallet-check` page. Not tested with a real OpenRouter sign in |
| 4.4 Texts | Done, in `drafts/`. `issue-wallet.md` waits for the check in the Claude Console |
| 4.5 `LEARN.md` | Done |
| 5 Numbers | Done, `CHECKS.md` |
| 5 Secrets | Done. No real key in the files or the history of the repos. The matches for `sk-ant-`, `sk-or-` and `Bearer` are made up test values. `.env` is ignored |
| 5 Clean copy | Done. A fresh clone of both repos passes all tests |
| 5 Servers | Mine are stopped. The wallet check on port 4700 was already running before this session, so it was left on |

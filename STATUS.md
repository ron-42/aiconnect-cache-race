# Status, 29 December 2026

| Step | State |
|---|---|
| 3 Key and wallet moment | Key: done. Wallet check: **not tested**, no result file came. Every wallet claim is left out |
| 4.1 Patch | Done. Branch `openrouter-prompt-cache`, one local commit on `upstream/main` `d7b0f1e`. The five commands pass, 2,718 tests |
| 4.1 Browser proof | Done. Real requests, simulated answers, in `results/browser/` |
| 4.1 Conflicts | Done. 9 open pull requests touch the same files, and none conflicts |
| 4.2 Measurement | Done. 102 calls, 1.13 USD of the 2.00 USD limit, no failed call |
| 4.3 Race page | Done. Built in `docs/`. Tested in Chromium with a simulated wallet. Not tested with a real wallet or a real OpenRouter sign in |
| 4.4 Texts | Done, in `drafts/`. No `issue-wallet.md`, since there is no wallet result |
| 4.5 `LEARN.md` | Done |
| 5 Numbers | Done, `CHECKS.md` |
| 5 Secrets | Done. No real key in the files or the history of the repos. The matches for `sk-ant-`, `sk-or-` and `Bearer` are made up test values. `.env` is ignored |
| 5 Clean copy | Done. A fresh clone of both repos passes all tests |
| 5 Servers | Mine are stopped. The wallet check on port 4700 was already running before this session, so it was left on |

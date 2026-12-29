<!-- Title: A chat signed in with OpenRouter on a Claude model asks Claude to cache the conversation -->

## How this pull request gets considered

This pull request is considered once two people other than its author reviewed its latest commit, with a GitHub review submitted with Approve or with a comment on the pull request that starts with the heading of their review. One writes a technical review that says what they ran and tested and the regressions they looked for. The other writes a direction review that names the rule of the project's direction the change follows, with arguments. A new commit needs the two reviews again. A maintainer then reviews the pull request and decides. Anyone may review, including friends. [CONTRIBUTING.md](https://github.com/tensorpass/aiconnect/blob/main/CONTRIBUTING.md#how-a-pull-request-gets-considered) gives the rule, the direction and the review template.

Ilan posts personal updates for everyone who contributes here in [Updates from Ilan](https://github.com/tensorpass/aiconnect/discussions/742). Click Subscribe on that page to get each one.

* [ ] I asked two people to review the latest commit, one with a technical review and one with a direction review, as CONTRIBUTING.md says.

## Issue

Fixes #ISSUE-NUMBER.

## What changes and why

A chat sends the whole conversation again on every model call. Claude caches a prompt only when the request asks for it, and the OpenRouter account did not ask, so a visitor on a Claude model paid full price for the same text on each call.

The OpenRouter account now sends `"cache_control": {"type": "ephemeral"}` at the top level of the body when the model id starts with `anthropic/` or `~anthropic/`. The field goes through a new optional field of the internal `WebSessionConfig`, which `src/index.ts` does not export. The TensorPass plan, the free answers and every other OpenRouter model send the same body as before.

Who meets it: a visitor who signs in with OpenRouter on a site that set `openRouterModel` to a Claude model. The default, `openrouter/auto`, is not covered. It picked Claude in 0 of 20 calls in my probe.

What it brings, measured on Claude's API directly with AI Connect 0.1.29's loop and guard:

| Questions | Runs | Input cost now | With caching | Saving |
|---|---|---|---|---|
| 1 | 3 | 1.5¢ | 1.0¢ | 32% (32% to 50%) |
| 3 | 3 | 8.3¢ | 2.6¢ | 69% (68% to 69%) |
| 5 | 3 | 14.6¢ | 3.7¢ | 75% (74% to 76%) |
| 10 | 1 | 50.9¢ | 8.3¢ | 84% |

Caching costs more when a chat ends after one call: 25% more input. The cache lives 5 minutes: with a 6 minute break before question 3, the saving over 3 questions was 44%.

That the field works through OpenRouter was checked apart: on Claude Sonnet 5.6, the second of two equal prompts read 0 tokens from the cache without the field and 7,159 with it. Claude Platform on AWS answered those calls. No other provider was tested. Method and raw results: https://github.com/ron-42/aiconnect-cache-race

Direction: rule 1, normal behaviour needs no option, and rule 3, the fix is where the request is built.

## How it was checked

`an OpenRouter chat on a Claude model asks Claude to cache the conversation` in `packages/core/src/webAccounts/accounts.test.ts` fails on main at `d7b0f1e`:

```
✖ an OpenRouter chat on a Claude model asks Claude to cache the conversation
  AssertionError [ERR_ASSERTION]: anthropic/claude-sonnet-5.6
  + actual - expected
  + undefined
  - {
  -   type: 'ephemeral'
  - }
```

A second test covers `openrouter/auto` and an OpenAI model. The tests of a plan call and of a free answers call now also check that the field is absent.

By hand: I ran the demo in Chromium with `openRouterModel` set to `anthropic/claude-sonnet-5.6` and asked two questions. Before the change, neither request carried `cache_control`. After it, both did. With `openrouter/auto`, neither did. The requests are real. OpenRouter's answers were simulated, so this run says nothing about cost.

I merged each open pull request that touches the same files, #1835, #1808, #1719, #1699, #1652, #1650, #1609, #1499 and #1491, with this branch on 29 December 2026. None conflicts.

* [ ] `npm audit --audit-level=high`
* [ ] `npm run lint`
* [ ] `npm run typecheck`
* [ ] `npm run build`
* [ ] `npm test`
* [ ] This pull request has one subject.

## Leak trace

Model, provider and date:
Request sent to the model:
Answer of the model:
What leaked:

## AI models

Models:

Claude Opus 5.6: wrote the change, its tests and the draft of this description, and ran the measurements

* [ ] I read every line of this change and can explain it in review.

## Licence

* [ ] This contribution is mine to submit, under the Apache License 2.0 as section 5 of `LICENSE` says.

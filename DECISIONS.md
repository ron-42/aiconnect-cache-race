# Decisions made without asking

- The old OpenRouter measurement script and the first wallet check page were removed. Neither was used for a result, and both are in the first commit.
- The measurement uses the SDK from npm (0.1.29). Its registry record names commit `24311fb`, the pinned one, so anyone can run it without a checkout.
- Chats of 1, 3 and 5 questions are the first questions of the same chat. Separate chats would have cost more and shown the same thing.
- Both arms run at `low` effort. Claude Sonnet 5.6 always thinks, and 800 tokens must hold its thinking and its answer.
- Claude's thinking blocks are not sent back. They are bound to the exact prompt, and the ON arm changes the nonce.
- The four last parts of the measurement ran at the same time, each with its own limit. The limits together stayed under 2 USD.
- The race page plays the run with the median saving, so the columns agree with the headline.
- The page shows the finished race when it opens, and the button plays it again. Nobody has to press a button to see the result.
- The page needs no site key. Without one, the SDK writes one warning to the console and offers no free answers, which the page does not need.
- OpenRouter visitors on the page get Claude Sonnet 5.6, the model of our probe. The default, `openrouter/auto`, would not test Claude.
- The browser proof sets `openRouterModel` in the demo as the page loads, because the demo has no setting for it. The checkout was not edited.
- The browser proof runs on Playwright 1.66.1 from this repo. The demo's own version had no browser installed.
- The check on your own account now allows links to the hosts of the docs. The first real wallet run stopped after 2 calls because the answer guard blocked a link. That run is not used.

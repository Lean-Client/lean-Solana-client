# Lean Client website

The homepage and /pairs serve the AMM frontend from [lean-amm/web](https://github.com/Lean-Client/lean-amm/tree/main/web). Its shared assets use /s/ and its RPC, market history, Jupiter and optional Titan Exchange routes use explicit rewrites in vercel.json. Each endpoint applies the same validation as the AMM site. Wallets remain in the browser.

The project guide lives at [/docs](https://leanclient.app/docs). Visit [/node](https://leanclient.app/node) for the validator setup guide and [/verify](https://leanclient.app/verify) for program build verification.

## Validator guide

The `/node` route serves `node.html` with `validator-guide.css` and `validator-guide.js`. It makes no validator or RPC requests. Network selection only changes the command to copy. Visitors run the commands on their own Linux machines.

Keep the build targets in sync with the [Makefile](../Makefile), network flags with [client/Main.lean](../client/Main.lean) and offline checks with [CI](../.github/workflows/ci.yml). The [contribution section](https://leanclient.app/node#contribute) links directly to the tests, source and proofs.

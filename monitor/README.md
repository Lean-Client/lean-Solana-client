# Lean Core MCP monitors

A hosted monitor watches selected Solana mainnet programs, one Lean AMM v2 pool, Fair Launches or any combination. The worker keeps sampling after you close your browser. Reconnect through [Lean MCP](https://leanclient.app/agents#monitor) to retrieve changes. Your agent can also poll the inbox while connected. There is no outbound messaging, wallet access or automatic trading.

## Follow a mint

Use `{"token":{"mint":"<mint address>","change_bps":100}}` to track controls, net supply, changes to sampled account permissions and membership. The default 100 basis points corresponds to one percentage point of supply. Concentration and large account balance changes accumulate from their last alert. An account moving out of the ranking has an unknown balance. A falling balance could represent a transfer, burn or swap. Check the transaction history before interpreting the change. Token watches cannot include a draft.

## Try a read-only watch

Ask your agent to use the following prompt.

> Plan a one-day watch for new USDC Fair Launches on Lean AMM v2. Require at least 48 hours of advance notice, a scheduled contribution window of at least 24 hours, proportional allocation and a wallet cap. Recheck each candidate with review_fair_launch. Include Lean AMM v2 program changes and new public proof receipts. Keep the frozen-code requirement. Show me one check and ask before creating the monitor. Never prepare a transaction.

Pass this object directly to `plan_monitor` and `check_monitor`.

```json
{
  "launches": {
    "currency": "USDC",
    "venue": "lean_amm_v2",
    "require_wallet_cap": true,
    "min_notice_seconds": 172800,
    "min_scheduled_window_seconds": 86400,
    "require_pro_rata": true
  },
  "programs": [{ "address": "E7t84KhzNoYonT5UmzYKPVvW3WJKazj2Q34A1fhiCDJs" }]
}
```

1. `plan_monitor` validates inputs and returns a `monitor` object. It creates no background work. `check_monitor` samples once and accepts the same rules without a draft. Review any `unmet` or `unknown` conditions.
2. With permission, call `create_monitor` with the returned `monitor`, `days` set to 1 and `confirm_start` set to true. A successful response says `queued` and returns a private `monitor_id`. Default lifetime is seven days. Choose one to seven days.
3. **Keep the handle private.** Anyone with it can read, pause, resume or delete the watch. Use a private MCP client and protected storage. Avoid sharing request histories, transcripts or logs. The worker stores a hash of the handle along with your rules and observations. Never provide signing material.
4. Pass `monitor_id` to `get_monitor` for status, missing sources, expiry and the last observations. A stale, paused or degraded watch may show old data. The first successful observation for each source establishes a baseline.
5. Pass `monitor_id` and `after` starting at zero to `read_alerts`. Save `next` as the next `after` once you process each page. Read again while `more` is true. Each page has up to 25 events. The latest 250 events are retained until expiry or deletion. If `history_gap` is true, inspect the current observations before continuing.
6. With permission, call `set_monitor_state` with `monitor_id`, `paused` and `confirm_change` set to true. Set `paused` to false to resume. Expiry stays fixed. To remove the rules and alert history, call `delete_monitor` with `monitor_id` and `confirm_delete` set to true. A lost handle cannot be recovered. The watch expires automatically.

## Fair Launch filters

The watch lifetime and the timing rules on each sale are separate. A one-day watch can discover a launch that opens in two days.

| Optional rule | What it measures |
| --- | --- |
| `min_notice_seconds` | Time from the on-chain announcement until deposits open. An instant opening gives zero notice. |
| `min_scheduled_window_seconds` | Time from opening to scheduled close. First-come sales can fill before then, even when settlement must wait. |
| `require_pro_rata` | Set to true to require proportional allocation with refunds of excess deposits. Omit it to include first-come sales. |

Both durations accept whole seconds from 0 to 31,536,000. The monitor recomputes the intervals from the timestamps. Listings missing required evidence or with conflicting observations produce an unavailable reading. The worker retains the last complete observations until a fresh sample succeeds. If creation fails, verify whether the hosted worker supports all requested filters. Do not silently drop a filter to start a watch.

Treat results as discovery. Run the `follow_up` tool and arguments on each candidate for a fresh finalized review. Check custody, proof scope and permissions separately. Wallet limits apply per address. These filters cannot establish time to fill, common ownership or how a linked farm distributes rewards.

## What changes trigger alerts?

- **Programs** — Watch up to four addresses. Compare finalized code hashes, deployment slots, authority changes and exact policy results. A frozen deployment is required by default. Review accepted free submissions and counted bounty receipts independently. A Directory entry is a discovery aid. Recheck the proof statement, assumptions, build and receipt before relying on it.
- **Fair Launch** — Use `launches: {}` for all mainnet launches. Filter by currency, venue, public launcher address, wallet cap, maximum flag count and the terms above. `SOL` and `USDC` select the corresponding raise currencies. `SPL` groups custom raise tokens, so check the exact `quote_mint`. Venues include `lean_amm_v2`, `lean_amm`, `raydium`, `meteora`, `meteora_dlmm` and `pump_fun`. Track new candidates, phase changes and departures from the filter.
- **AMM v2** — Start with `get_v2_pool` for the pool and ordered mints. Set `market` to one `monitor_markets` watch. Set `criteria` separately for the AMM program. Limits compare indicative B per A prices before fees, real token reserves in base units and pool fees in parts per billion. Changes in either real reserve accumulate against the last alert baseline. `liquidity_change_bps` defaults to 500, or 5%. Swaps can also change reserves.
- **Coverage** — Polling targets a 60 second delay after each sample. Shared public reads may be reused for 12 seconds. Delays, outages and changes between samples can leave gaps. The worker records unavailable sources and recovery. It can miss short-lived changes.

## Optional unsigned swap preparation

A watch starts read-only. For an optional **single attempt** at a draft, first review a fresh `quote_v2_swap`, the account addresses and the exact rules. Get explicit user approval before including `draft` in `plan_monitor` or `create_monitor`.

The draft pins a public wallet, input mint, existing classic SPL input and output token accounts, exact raw input, absolute minimum raw output, a quoted `review_sha256` fingerprint, slippage of 0–500 basis points, a Unix expiry within 24 hours and `confirm_prepare: true`. For an explicitly accepted upgradeable AMM, require its exact deployed code hash. A separate program watch can require specific proof statements. Launch filters and newly discovered Directory receipts are informational.

The worker attempts preparation only when a known unmet condition becomes met on a later check and all market and explicit program policies pass. An initial match, recovery from unknown gating data, a long sampling gap or the first read after resuming cannot trigger it. The attempt consumes the approval even when blocked. The worker rechecks the policies, quote, account order and instruction bytes. It preserves the greater of the absolute output floor and the fresh quote’s slippage floor.

`read_alerts` returns an unsigned instruction for at most 60 seconds, bounded by your approval expiry. For a separate user-approved one-time check, `prepare_guarded_swap` takes `market`, optional `criteria` and `programs`, and `draft`. Inspect the current conditions, decode and simulate independently before any wallet approval. The instruction encodes input and minimum output. Policy checks and review deadlines are off-chain. Deleting a watch cannot revoke an instruction previously copied.

## Worker operation

The Node 24 worker runs in one service with persistent SQLite storage mounted at `/data`. Only fixed public readers are used. It accepts JSON controls at `POST /v1` and a health check at `GET /healthz`. A lease prevents duplicate processing. Pausing or deleting invalidates an in-flight lease. Capacity is 60 monitors including paused watches, 10 creations per minute and 600 total control requests per minute. Handle `capacity` and `rate_limited` by backing off.

Run the offline tests from the repository root with `node --test tests/mcp.cjs tests/monitor.mjs`. They exercise fixed readers, both swap directions, instruction rejection, outage recovery, durable history, retention and monitor controls.

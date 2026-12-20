# WarmRoute backend

Use Node 22 or later. From backend/ run `npm install`, then `npm test`.
`npm run bundle` builds the single-file Lambda in dist-lambda/ (esbuild).

The engine itself (allocation, claims, re-planning, check-in parsing) lives in
`shared/engine/` so the browser demo runs exactly the same code. This folder
adds the DynamoDB store, the Bedrock check-in reader and the Lambda handler.
Run `npm run local` for an in-memory HTTP server on http://127.0.0.1:8787.
The frontend can use that value as VITE_API_URL. The dev server loses its
data when restarted. Lambda uses DynamoDB exclusively.

The public demo has no login. Use fictional data only. Anyone with the URL
can change the forecast, cancel a claim with a known volunteer ID, or reset
the demo. Remove the stack after the event if it is no longer needed.

## Smoke test

From backend/ run these commands with the local URL or the deployed API URL.

```sh
node scripts/seed.mjs http://127.0.0.1:8787
node scripts/race-test.mjs http://127.0.0.1:8787
```

The first read seeds an empty table. Pass `--reset` after the URL to
explicitly replace the live demo. The race leaves one claim in place.
Each of the 100 attempts uses a different request ID, even for the same volunteer.
Only HTTP 200 with a claimed bundle and HTTP 409 with ALREADY_CLAIMED count.
Expected output is `1 succeeded, 99 rejected`.

## How the numbers work

The API reports total need as specified in shared/contract.ts. Subtract
external and delivered stock for the outstanding physical need. In-transit
and assigned bundles also count toward coverage when planning new shipments.
The allocator never moves an in-transit or delivered bundle. A volunteer can
explicitly cancel in transit, which returns it to its collection point.

Re-plans are stable: bundles keep their destination unless the shelter no
longer needs them at all, or (for unclaimed bundles only) another shelter is at
least 15 percentage points further behind. `lastPlan` in the state lists what
moved and how many bundles kept their destination.
For a fresh plan, the lowest covered fraction gets the next whole bundle. Ties use the share
of children and older adults plus 0.25 for outdoor shelters, then direct
distance from the collection point. An indivisible bundle may overshoot a
small remaining need. Excess bundles lose their destination when everyone
is covered. A forecast override persists until a demo reset. The live
forecast uses the Ranchi daily minimum from [Open-Meteo](https://open-meteo.com/)
in India time and refreshes hourly. If unavailable, it uses 8 °C.

## Sandboxes and check-ins

Each request may carry `x-warmroute-sandbox`. Each sandbox is its own DynamoDB
item (`sbx#<id>`) with a 3-day TTL, so judges never reset each other's demo.
The scheduled sweep looks after the shared `live` item; sandboxes release
expired claims the next time they are read.

`POST /shelters/{id}/checkin` sends the caretaker's text to Claude on Amazon
Bedrock (`bedrock-runtime`, model from `BEDROCK_MODEL_ID`) with a JSON schema,
and returns a proposal only. Nothing changes until `/headcount` is called. If
Bedrock fails, times out or is not enabled, the keyword reader in
`shared/engine/checkin.ts` answers instead.

## Writes and retries

A single small state item gives each reader a consistent plan. A revision
condition prevents concurrent updates from overwriting each other.
The transaction also checks the bundle version and availability or expiry
for a claim, and saves a separate request receipt atomically on success.
Pickup checks the opposite side of the same deadline. An EventBridge rule
sweeps abandoned claims each minute. There is no dependency on TTL.

Reusing a successful request ID with the same action and parameters returns
the original result. A changed payload with that ID is rejected. Reset starts
a new generation. Old receipts stay in the table until stack removal.
This design is for the small demo. DynamoDB's 400 KB item limit and contention
on one state record would require partitioning for larger relief networks.

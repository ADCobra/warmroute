# WarmRoute

**When winter relief is scarce, every blanket counts.**

WarmRoute helps volunteer groups get donated blankets and jackets to the night shelters that need them most during a cold night. It decides which shelter each bundle should go to, stops two volunteers from claiming the same bundle, and re-plans automatically when something changes: a delivery from another group, a volunteer cancelling, or the temperature dropping.

Built for **Winter Hacks 2026** (WeMakeDevs × AWS Builder Center).

## What it does

- **Fair allocation, explained.** Every shelter gets its fair share before anyone is topped up. Children, elderly people and people sleeping outdoors raise priority. Each decision comes with a plain-English reason.
- **Winter-aware.** Tonight's Ranchi minimum comes from Open-Meteo. Below 5 °C, each person needs two of an item instead of one, so a colder forecast raises demand and the plan rebalances.
- **No double claims.** If two volunteers tap Claim on the same bundle at the same moment, exactly one wins (a DynamoDB conditional write) and the other is offered the next-closest bundle. 100 simultaneous claims give 1 success and 99 rejections.
- **Stable re-planning.** When a shelter gets blankets from elsewhere, a volunteer cancels or the forecast changes, WarmRoute keeps every destination it can. A bundle only moves if its shelter no longer needs it, or if it is unclaimed and another shelter is clearly further behind. The coordinator sees exactly what moved ("1 moved, 12 unchanged").
- **Shelter check-in in Hinglish.** A caretaker types one line, such as *"aaj raat 30 log hain, 6 bacche, 4 buzurg, sab bahar so rahe"*. Claude on Amazon Bedrock turns it into headcounts, the coordinator confirms with one tap, and the plan updates. The allocation never depends on AI: if Bedrock is unavailable, a built-in keyword reader answers instead.
- **QR labels for every bundle.** Volunteers scan a bag to claim, pick up and deliver it. Donors scan the same code to see its whole journey, ending at the shelter it reached.
- **Story mode.** One button plays the whole cold-night scenario step by step against the live backend: shortage, a double claim, an outside donation, a cancellation, a cold snap, a check-in and a delivery.
- **Under the hood.** A side panel shows what AWS did for each request: Lambda time, DynamoDB conditional writes, rejected stale writes and retries.
- **A private demo for every visitor.** Each browser gets its own copy of the demo (`?demo=<id>` in the URL), so people trying the live link at the same time never reset each other. Sandboxes expire after 3 days through DynamoDB TTL.

## Screens

| Route | Who it's for |
|---|---|
| `#/` | Coordinator: map of Ranchi, shelter coverage, live activity, and why each bundle goes where it goes |
| `#/volunteer/<id>` | Volunteer phone screen: claim, pick up, deliver, cancel |
| `#/race` | Demo: two volunteers claim one bundle at once, plus a 100-claim stress test |
| `#/labels` | Printable QR labels, one per bundle |
| `#/b/<id>` | What a QR label opens: the bundle's journey, plus claim, pick-up and deliver buttons |

Add `?demo=live` to the URL to open the shared demo instead of a private one.

## Architecture (AWS)

```mermaid
flowchart LR
  V[Volunteer phone] --> A
  C[Coordinator] --> A
  D[Donor scans QR] --> A
  A[AWS Amplify<br/>React app] -->|HTTPS + sandbox id| G[API Gateway<br/>HTTP API]
  G --> L[AWS Lambda<br/>Node 22 engine]
  L -->|TransactWriteItems<br/>with conditions| T[(DynamoDB<br/>one item per demo, TTL)]
  E[EventBridge<br/>every minute] -->|release expired claims| L
  L -->|shelter check-ins| B[Amazon Bedrock<br/>Claude]
  L -->|tonight's minimum| O[Open-Meteo]
```

| Part | AWS service |
|---|---|
| Frontend hosting | AWS Amplify |
| API | Amazon API Gateway (HTTP API) |
| Allocation, claims and re-planning | AWS Lambda (TypeScript, Node 22) |
| Shelters, bundles, claims | Amazon DynamoDB (transactions with condition expressions; TTL for sandboxes) |
| Claim expiry sweep | Amazon EventBridge (every minute) |
| Reading Hinglish shelter check-ins | Amazon Bedrock (Claude, structured JSON output) |
| Logs | Amazon CloudWatch Logs |
| Infrastructure as code | AWS SAM, region ap-south-1 (Mumbai) |

The engine (`shared/engine/`) is plain TypeScript with no AWS dependency. Lambda runs it with a DynamoDB store; the browser demo runs the very same code with localStorage, so the two can never drift apart.

The API contract is in [`shared/contract.ts`](shared/contract.ts) and explained in [`docs/api-contract.md`](docs/api-contract.md).

## Run the frontend locally

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. With no `VITE_API_URL` set, the app runs the same engine in the browser with localStorage in place of DynamoDB (data is shared across tabs). To use the AWS backend, copy `frontend/.env.example` to `frontend/.env` and set `VITE_API_URL` to the API Gateway URL.

## Repository layout

| Folder | Contents |
|---|---|
| `frontend/` | React + Vite + TypeScript app, Leaflet map, mock API |
| `backend/` | Lambda handler, DynamoDB store, Bedrock check-in reader, tests |
| `infra/` | AWS SAM template and deploy scripts |
| `shared/` | API contract and the engine (allocation, claims, re-planning) shared by frontend and backend |
| `docs/` | Contract and planning notes |

## Tests

```bash
cd backend && npm install && npm test   # 15 tests: allocation, stable re-planning, 100-way claim race, expiry, sandboxes, check-ins
npm run local                           # in-memory API on http://127.0.0.1:8787
node scripts/race-test.mjs http://127.0.0.1:8787   # expect "1 succeeded, 99 rejected"
```

GitHub Actions runs the tests, the race test and the frontend build on every push.

## Known limits

- Each demo is one DynamoDB item. That keeps every reader's plan consistent and makes claims a single conditional write, but an item is capped at 400 KB and every write to one demo contends on it. A city-wide version would store one item per shelter and per bundle and use multi-item transactions, or partition by area.
- Distances are straight lines. Amazon Location Service road routes would improve ETAs and tie-breaks.
- There is no login in the demo; volunteers pick a persona. A real deployment would add Amazon Cognito.
- Sandboxes release expired claims when they are next read; the scheduled sweep covers the shared demo.

## Data

Shelter names, people counts and donations are **sample data** for the demo. Locations are real Ranchi neighbourhoods.

## Credits

- Map: [Leaflet](https://leafletjs.com/) (BSD-2-Clause) with [OpenStreetMap](https://www.openstreetmap.org/copyright) tiles (© OpenStreetMap contributors, ODbL).
- Weather: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0).
- QR codes: [node-qrcode](https://github.com/soldair/node-qrcode) (MIT).
- Claude models on Amazon Bedrock read shelter check-ins.

## AI tools used

Built with help from Claude Code (Anthropic) and Codex (OpenAI), as allowed by the hackathon rules.

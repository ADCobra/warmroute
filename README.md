# WarmRoute

**When winter relief is scarce, every blanket counts.**

WarmRoute helps volunteer groups get donated blankets and jackets to the night shelters that need them most during a cold night. It decides which shelter each bundle should go to, stops two volunteers from claiming the same bundle, and re-plans automatically when something changes: a delivery from another group, a volunteer cancelling, or the temperature dropping.

Built for **Winter Hacks 2026** (WeMakeDevs × AWS Builder Center).

## What it does

- **Fair allocation, explained.** Every shelter gets its fair share before anyone is topped up. Children, elderly people and people sleeping outdoors raise priority. Each decision comes with a plain-English reason.
- **Winter-aware.** Below 5 °C, each person needs two of an item instead of one, so a colder forecast raises demand and the plan rebalances.
- **No double claims.** If two volunteers tap Claim on the same bundle at the same moment, exactly one wins and the other is offered the next-closest bundle.
- **Live re-planning with as few moves as possible.** When a shelter gets blankets from elsewhere or a volunteer cancels, only the bundles that need to move are redirected.

## Screens

| Route | Who it's for |
|---|---|
| `#/` | Coordinator: map of Ranchi, shelter coverage, live activity, and why each bundle goes where it goes |
| `#/volunteer/<id>` | Volunteer phone screen: claim, pick up, deliver, cancel |
| `#/race` | Demo: two volunteers claim one bundle at once, plus a 100-claim stress test |

## Architecture (AWS)

| Part | AWS service |
|---|---|
| Frontend hosting | AWS Amplify |
| API | Amazon API Gateway (HTTP API) |
| Allocation and claims | AWS Lambda (TypeScript) |
| Shelters, bundles, claims | Amazon DynamoDB (conditional writes for claims) |
| Claim expiry sweep | Amazon EventBridge (every minute) |
| Infrastructure as code | AWS SAM, region ap-south-1 (Mumbai) |

The API contract is in [`shared/contract.ts`](shared/contract.ts) and explained in [`docs/api-contract.md`](docs/api-contract.md).

## Run the frontend locally

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. With no `VITE_API_URL` set, the app uses an in-browser mock API that follows the same contract (data is shared across tabs). To use the AWS backend, copy `frontend/.env.example` to `frontend/.env` and set `VITE_API_URL` to the API Gateway URL.

## Repository layout

| Folder | Contents |
|---|---|
| `frontend/` | React + Vite + TypeScript app, Leaflet map, mock API |
| `backend/` | Lambda handlers and allocation engine |
| `infra/` | AWS SAM template |
| `shared/` | API contract shared by frontend and backend |
| `docs/` | Contract and planning notes |

## Data

Shelter names, people counts and donations are **sample data** for the demo. Locations are real Ranchi neighbourhoods.

## AI tools used

Built with help from Claude Code (Anthropic) and Codex (OpenAI), as allowed by the hackathon rules.

# WarmRoute: when winter relief is scarce, every blanket counts

*Winter Hacks 2026 submission draft. Fill in the links in the last section before submitting.*

## The problem

Ranchi winters drop below 5 °C, and people sleep in night shelters, community halls and on footpaths. Student groups and NGOs collect blankets and jackets, but on the night they run into the same three problems:

1. **There is never enough**, and nobody can see which shelter is furthest behind, so the nearest or loudest shelter gets served first.
2. **Volunteers collide.** Two people drive to the same drop box for the same bag while another bag waits.
3. **The night changes.** Another group drops off blankets, a volunteer cancels, the temperature falls, a shelter fills up. A plan made at 6 PM is wrong by 9 PM.

## What WarmRoute does

WarmRoute is a coordination app for one city on one cold night.

- **Fair allocation, explained.** Each bundle goes to the shelter with the lowest coverage of tonight's need. Children, older people and people sleeping outdoors break ties, then distance. Every decision comes with a plain-English reason the coordinator can read out.
- **Winter-aware need.** Tonight's minimum comes from Open-Meteo. Below 5 °C every person needs two of each item, so a colder forecast raises need and the plan rebalances.
- **Re-plans before nightfall.** An EventBridge schedule checks the forecast at 4, 7 and 10 PM IST and re-plans if the night got colder.
- **No double claims.** A claim is a DynamoDB conditional write. When two volunteers tap at once, exactly one wins and the other is offered the next-closest bundle. 100 simultaneous claims give 1 success and 99 rejections.
- **Stable re-planning.** When something changes, WarmRoute keeps every destination it can and only moves the bundles that have to move ("1 moved, 12 unchanged"). Volunteers already driving are not sent somewhere new without a reason.
- **Low-stock alerts.** When a shelter drops below half of tonight's need, coordinators get an email or SMS through Amazon SNS.
- **Check-ins in Hinglish.** A caretaker types "aaj raat 30 log hain, 6 bacche, 4 buzurg, sab bahar so rahe". Claude on Amazon Bedrock turns it into headcounts and a human confirms with one tap. Allocation never depends on the model; a keyword reader takes over if Bedrock is unavailable.
- **Built for volunteers' phones.** The app is installable on the home screen, shows road routes and driving times from Amazon Location Service, queues taps when there is no signal, and takes a delivery photo that goes straight to Amazon S3.
- **Proof for donors.** Every bundle has a QR label. Scanning it shows the bundle's journey and the delivery photo.
- **Hindi and English.** The whole interface, including the activity log and allocation reasons, switches to Hindi with one tap.
- **Impact, not just logistics.** The impact dashboard shows people kept warm, cold hours avoided, and how fair the plan is (the coverage of the worst-off shelter and the gap between shelters), before and after the last re-plan.

## From one city to a platform

Open **More** in the app for the parts that make WarmRoute something many NGOs could run on:

- **Rewind the night (event sourcing and CQRS).** Every change is written to an append-only journal in the same DynamoDB conditional write as the state. Drag a slider to see the city at any moment of the night; a DynamoDB Stream feeds an audit log, the S3 data lake and live updates.
- **Instant updates on every phone.** An API Gateway WebSocket API pushes a message after each committed write, so nobody polls.
- **Offline-first sync.** Taps carry a hybrid logical clock and go to `/sync` in one batch. The server applies them in order with clear rules: you lost a race (here is another bundle), you were superseded, or your delivery was accepted even though your claim expired offline, because nobody else took the bag.
- **Many cities, many roles.** Tenants (Ranchi, Dhanbad) are isolated by partition key; Cognito groups are roles (coordinator, volunteer, shelter, viewer) checked in the engine; least-privilege IAM, WAF on sign-in, Amplify hosting.
- **What if?** Move a slider (colder, more people, more donations, no-shows) and see the risk across 400 possible nights, plus a plan made for a bad night when it would help.
- **Demand forecast.** Past nights in the data lake (S3, Glue, Athena) predict a likely range of people per shelter tonight.
- **No smartphone needed.** Caretakers check in by WhatsApp or by keying numbers on any phone; signed webhooks put the check-in in the coordinator's inbox. Relief cells get open data as JSON and CSV.
- **Reliability you can see.** SLOs with an error budget, burn-rate alarms, canary deploys with automatic rollback, a chaos switch on the claim path, a k6 load test, and a proof: a TLA+ model and an exhaustive model check (in the tests and in the browser) that a bundle can never be double-claimed.
- **One trip, many stops.** Volunteers get routes that fit their vehicle, their free hours and each shelter's opening hours. On the demo night that is about 36 km together instead of about 124 km with one trip per bundle (straight-line distances).
- **AI drafts, a person decides.** Claude on Amazon Bedrock writes the night's plan in English and Hindi. Every number of 10 or more is checked against the data, a coordinator approves or rejects it, and everything is logged.
- **Privacy first.** Residents are counted, never named. Other words in a check-in are masked, the original is encrypted with AWS KMS and erased within a day, and a volunteer can be erased with one button.
- **Works for more people.** Automated WCAG AA checks on every page in two languages, and a 9 KB volunteer page for 2G.
- **Open to other systems.** Signed webhooks and a TypeScript client generated from the OpenAPI file.
- **Safe experiments and visible costs.** Feature flags in AWS AppConfig that roll back by themselves, a fair test of a new planner, and the cost of each city.
- **Engineering culture.** ADRs, a STRIDE threat model, runbooks and an RFC are in `docs/`.

The first screen stays simple: a 3D map, a five-step guided tour, and everything else folded away until you switch to Expert.

## How we built it

| Need | AWS service |
|---|---|
| Hosting the React app | AWS Amplify |
| API | Amazon API Gateway (HTTP API) |
| Allocation, claims, re-planning | AWS Lambda (TypeScript, Node 22) |
| State and claims | Amazon DynamoDB: one item per bundle and shelter, `TransactWriteItems` with condition expressions, TTL for private sandboxes |
| Releasing stale claims | Amazon EventBridge, every minute |
| Re-planning before a cold night | Amazon EventBridge, 4, 7 and 10 PM IST |
| Reading Hinglish check-ins | Amazon Bedrock (Claude, structured JSON output) |
| Low-stock alerts | Amazon SNS |
| Road routes, ETAs and the route matrix | Amazon Location Service (Routes API) |
| Night plan drafts | Amazon Bedrock (Claude with read-only tools) |
| Encrypting private fields | AWS KMS |
| Feature flags | AWS AppConfig |
| Webhooks to partner NGOs | Amazon SQS and AWS Lambda |
| Delivery photos | Amazon S3, private bucket, presigned URLs, 7-day lifecycle |
| Failed events | Amazon SQS dead-letter queue |
| Logs, metrics, dashboard, alarms | Amazon CloudWatch (structured JSON logs, Embedded Metric Format) |
| Tracing | AWS X-Ray |
| Journal → audit log, lake, push | DynamoDB Streams → Lambda projector → Data Firehose → Amazon S3 (Parquet) |
| Live updates | API Gateway WebSocket API |
| Analytics | AWS Glue (partition projection) and Amazon Athena |
| Sign-in, roles and tenants | Amazon Cognito, AWS WAF, IAM `dynamodb:LeadingKeys` |
| Safe releases | Lambda alias and AWS CodeDeploy canary with alarm rollback |
| Infrastructure as code | AWS SAM, ap-south-1 (Mumbai) |

The engine in `shared/engine/` is plain TypeScript with no AWS dependency. Lambda runs it against DynamoDB; the browser demo runs the very same code against browser storage, so the public demo link works even without the backend, and the two can never drift apart. Every visitor gets a private copy of the demo, so judges trying the link at the same time never reset each other.

**Live on AWS now.** The demo runs in Mumbai (ap-south-1). On 20 December 2026 we sent 100 simultaneous claims for one bundle to the live API: 1 succeeded and 99 were rejected. Three parts are built but waiting for AWS to enable them on our new account: Claude on Bedrock (the built-in rules answer until then), the Firehose feed into the data lake, and CodeDeploy canary releases.

## Challenges

- **Correct concurrency.** We began with one DynamoDB item per demo, and every claim competed for it. Now each bundle is its own item. A claim checks that bundle's revision in one conditional transaction, so claims on different bundles never block each other, and planning runs afterwards from the stream.
- **Re-planning without chaos.** A naive optimiser reshuffles everything on every change. Our stable re-plan starts from current destinations and moves a bundle only when its shelter no longer needs it, or when it is unclaimed and another shelter is at least 15 percentage points further behind.
- **Optimising without losing trust.** Greedy rules are easy to explain but decide one bundle at a time. We added a min-cost-flow optimiser that plans all bundles at once, then made greedy its floor: its plan is used only when it scores strictly better and is no less fair. A property test over 400 random nights checks it never loses to greedy, never moves a delivered or claimed bundle, and doesn't churn when re-run.
- **Offline replays without double counting.** Each volunteer tap gets an idempotency key on the phone, before it is queued. The receipt is written in the same transaction as the change, so a replay returns the saved answer.
- **AI where it helps, not where it decides.** Bedrock reads messy Hinglish well, but the allocation stays a deterministic, explainable function with tests.

## What we're proud of

- A full cold night (shortage, a double claim, an outside donation, a cancellation, a cold snap, a check-in and a delivery) plays end to end in 60 seconds.
- 94 backend tests and 3 for the client, including a 100-way claim race (also under injected faults), a 400-night property test of the optimiser against greedy, journal replay at every point of a night, offline-sync conflict rules and an exhaustive model check of the claim protocol, run in GitHub Actions on every push.
- It's operable: one JSON log line and a set of CloudWatch metrics per request, X-Ray traces of every AWS call, a dashboard with alarms, and a dead-letter queue so no failed alert disappears.
- Re-planning measurably improves fairness. In the demo, when another group drops 20 blankets at Station Road, moving a single bundle lifts the worst-off shelter from 40% to 50% coverage and nearly halves the gap between shelters. The impact dashboard shows the before and after.

## What's next

- Turn on Bedrock, Firehose and CodeDeploy once AWS enables them on the account, and replace the cost estimates with measurements.
- Test with volunteers, shelter caretakers and screen-reader users.
- Connect a real WhatsApp Business provider and an Amazon Connect phone line to the signed webhooks.
- Weather per tenant city, and a SageMaker model trained on real (not sample) history.

## Links

- Live demo: https://main.d1b4iaenv35567.amplifyapp.com (home page; the [60-second demo](https://main.d1b4iaenv35567.amplifyapp.com/#/start))
- Video: `https://…`
- Every advanced feature, and whether it is live, local or simulated: [FEATURES.md](FEATURES.md)
- Code: `https://github.com/…`

*Shelter names, headcounts and donations in the demo are sample data. Locations are real Ranchi neighbourhoods.*

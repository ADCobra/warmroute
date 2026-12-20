# What WarmRoute costs to run

An estimate, not a bill: the stack has not run on AWS yet. US dollars a month, before tax, Mumbai (ap-south-1) list prices from the AWS Price List API of 10 to 17 December 2026. Two cities in one cell, after always-free allowances. New-account credits are not counted.

| Deliveries a month | 1,000 | 100,000 | 1,000,000 |
| --- | ---: | ---: | ---: |
| API Gateway (HTTP API) | $0.01 | $0.54 | $5.41 |
| Lambda (arm64) | $0.00 | $0.12 | $2.96 |
| DynamoDB (on-demand) | $0.19 | $2.70 | $25.57 |
| Live updates (WebSocket) | $0.09 | $8.80 | $88.00 |
| Data lake (Firehose to Parquet) | $0.00 | $0.19 | $1.93 |
| Logs and traces (kept 7 days, sampled) | $0.00 | $2.08 | $16.45 |
| Check-in queue (SQS) | $0.00 | $0.00 | $0.00 |
| Web app (Amplify) | $0.01 | $0.90 | $9.00 |
| Metrics and alarms (fixed) | $3.30 | $3.30 | $3.30 |
| Encryption key (fixed) | $1.00 | $1.00 | $1.00 |
| Web firewall (fixed; guards sign-in) | $8.00 | $8.00 | $8.00 |
| **Total** | **$12.59** | **$27.63** | **$161.61** |
| **Per delivery** | **$0.01259** | **$0.00028** | **$0.00016** |
| With a standby region | $13.61 | $30.69 | $183.87 |
| Without free allowances | $16.65 | $33.62 | $175.78 |

`npm run cost` in `backend/` prints this table, and the app shows it under **More → What it costs**.

## What it tells us
- **Small scale is almost all fixed cost.** The demo runs without sign-in, so it has no firewall and would cost about $4.50 a month.
- **Live updates are the largest cost at a million deliveries**, because each change goes to every open screen. The volunteer screen could ask only for its own bundles next.
- **Claims are cheap.** 1,000 requests in the load-test mix use 9,553 read and 4,964 write units, which with API Gateway and Lambda comes to **$0.0063**.

## Where the numbers come from
**Measured** by `npm run measure`, which plays one night through the production write path on a table that follows DynamoDB's billing rules. Per delivery: 5.15 requests, 34.3 read units, 28.9 write units, 5.3 pushes, 4.6 journal entries.

**Assumed**, to be replaced with real figures after a deploy: 40 ms billed per Lambda run at 256 MB, 10 KB of logs per delivery, 10 screens open per city for 14 minutes per delivery, 0.06 MB of web downloads per delivery, one check-in by WhatsApp or phone per 20 deliveries.

**Left out:** map tiles, road routes and the route matrix (Amazon Location), Claude on Bedrock for check-ins and night plans, webhooks, SMS, WhatsApp and phone charges, delivery photos, data transfer from the API, Route 53 and CloudFront for the optional domain and edge cache, and the standby stack's own fixed costs.

## Keeping it honest after launch
- Each request's log line has its city, its read and write units and its price. The saved query **Cost by city** adds them up. Cost tags cannot do this, because all cities in a cell share one table and one function.
- Every resource is tagged `Project`, `Stage` and `Cell`, so Cost Explorer can split the bill by cell once those tags are activated in the billing console.
- `BUDGET_USD=50 ALERT_EMAIL=… bash infra/deploy.sh` emails at 50% and 80% of the limit, and when the forecast passes 100%.

## Out of season
From March to October the timed jobs run hourly instead of every minute, and the forecast is checked once a day instead of three times. This is a month with no deliveries:

| Cities | Winter setting | Off-season setting |
| --- | ---: | ---: |
| 2 | $12.46 | $12.30 |
| 100 | $20.30 | $12.43 |

Almost everything is paid per use, so an idle summer is cheap anyway, and the saving is small until there are many cities. The firewall, alarms and encryption key cost the same all year.

## Cost per city
**More → What it costs** shows each city's requests, cost, month-end forecast and share of the fixed costs, and points out a day that costs far more than usual. It covers API Gateway, Lambda and DynamoDB, added up each night from the logs. In the browser demo it is an estimate from tonight's activity.

## When to change plan
Switch DynamoDB to `TableMode=provisioned` when traffic is steady. A provisioned write unit costs $0.00074 an hour, the same as about 1,040 on-demand writes, so it is cheaper once a unit is busy more than about 29% of the time. Relief work peaks for a few hours at night, so on-demand should stay cheaper for most cities.

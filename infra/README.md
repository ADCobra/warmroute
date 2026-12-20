# Deploy WarmRoute in Mumbai

`bash infra/deploy.sh` deploys the demo: one cell with both cities, no sign-in, no standby.
`bash infra/deploy.sh staging` or `prod` deploys every cell of that environment, its standby in
Hyderabad and its CloudFront cache (`environments.json`, `cells.json`). Add `DRY_RUN=1` to see the
plan without touching AWS. ap-south-2 must be enabled in the account before using a standby.

The account needs permission to create the resources in `template.yaml` and the SAM deployment
bucket. Running it costs money: see [the cost model](../docs/cost-model.md), and set
`BUDGET_USD=20 ALERT_EMAIL=you@example.com` to get budget emails.

## Amazon Bedrock

Check-ins and night plans use Claude on Amazon Bedrock (the `bedrock-runtime` endpoint, global
inference profiles, called from ap-south-1). Before the demo, sign in as an administrator, open the
Bedrock console in Mumbai and send one message to Claude Haiku 5.5 and one to Claude Opus 5.5 in the
playground: the first use switches a model on for the account, and the Lambda roles may not do that.
Ordinary check-ins use `global.anthropic.claude-haiku-5-5` and hard ones and night plans
`global.anthropic.claude-opus-5-5`; override them with `BedrockSmallModelId` and `BedrockModelId`.
Without access, check-ins still work through the built-in keyword reader.

## From the repository

Run `npm install`, `npm test` and `npm run bundle` in backend/. With AWS CLI and SAM CLI signed in,
run `bash infra/deploy.sh` from the repository root. This deploys the compiled
JavaScript directly and prints the base URL after CloudFormation finishes.

## From AWS CloudShell

After `npm test` and `npm run bundle` locally run `python -B infra/package.py` from the repository
root. Upload only infra/warmroute-cloudshell.zip to an empty CloudShell
working directory. It deploys the backend only: the ZIP has no frontend, so the script stops at the web app build. Use a full copy of the
repository to deploy everything. The ZIP contains the bundled handler, smoke scripts, template and deploy script. It contains no credentials.

```sh
unzip warmroute-cloudshell.zip
bash infra/deploy.sh
```

To get low-stock alerts by email, pass an address (AWS sends a confirmation email first; click it):

```sh
ALERT_EMAIL=you@example.com bash infra/deploy.sh
```

The stack also creates the SNS topic, a private S3 bucket for delivery photos (deleted after 7 days) and
IAM access to Amazon Location Service routes. Nothing needs to be created by hand.

The script validates the SAM template, deploys to ap-south-1, prints the
API URL and checks GET /state. Then run the following, replacing the URL.

```sh
node backend/scripts/race-test.mjs https://YOUR-API.execute-api.ap-south-1.amazonaws.com
```

Use the base URL without /state for VITE_API_URL. Verify the 100-request
result before presenting. The local race alone does not verify DynamoDB.
Use the dedicated demo stack only. Removing it also removes the demo table.

## Frontend on AWS Amplify

From a full copy of the repository, `deploy.sh` also builds the web app with the right API addresses,
uploads it to Amplify and prints its URL. Nothing needs to be set by hand.

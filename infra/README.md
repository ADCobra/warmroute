# Deploy WarmRoute in Mumbai

The SAM stack warmroute-demo creates a public HTTP API, a Node 22 Lambda,
its execution role and log group, a DynamoDB table, and a one-minute
EventBridge schedule. The account needs permission to create these resources
and the SAM deployment bucket. Usage can consume AWS credits.

## Amazon Bedrock

Shelter check-ins use Claude on Amazon Bedrock (the `bedrock-mantle` endpoint,
global routing from ap-south-1). Enable access to the model in the Bedrock
console (Model access) before the demo. The default model is
`anthropic.claude-opus-5-5`; override it with the `BedrockModelId` parameter.
Without access, check-ins still work through the built-in keyword reader.

## From the repository

Run `npm install`, `npm test` and `npm run bundle` in backend/. With AWS CLI and SAM CLI signed in,
run `bash infra/deploy.sh` from the repository root. This deploys the compiled
JavaScript directly and prints the base URL after CloudFormation finishes.

## From AWS CloudShell

After `npm test` and `npm run bundle` locally run `python -B infra/package.py` from the repository
root. Upload only infra/warmroute-cloudshell.zip to an empty CloudShell
working directory. The ZIP contains the bundled handler, smoke scripts, template and deploy script. It contains no credentials.

```sh
unzip warmroute-cloudshell.zip
bash infra/deploy.sh
```

The script validates the SAM template, deploys to ap-south-1, prints the
API URL and checks GET /state. Then run the following, replacing the URL.

```sh
node backend/scripts/race-test.mjs https://YOUR-API.execute-api.ap-south-1.amazonaws.com
```

Use the base URL without /state for VITE_API_URL. Verify the 100-request
result before presenting. The local race alone does not verify DynamoDB.
Use the dedicated demo stack only. Removing it also removes the demo table.

## Frontend on AWS Amplify

Build the frontend with the API URL, then host the static files on Amplify:

```sh
cd frontend
echo "VITE_API_URL=https://YOUR-API.execute-api.ap-south-1.amazonaws.com" > .env
npm ci && npm run build
```

In the Amplify console choose Create new app, then Deploy without Git, and
upload a ZIP of `frontend/dist`. Or connect the GitHub repository with build
command `cd frontend && npm ci && npm run build` and output folder
`frontend/dist`, and set `VITE_API_URL` as an environment variable.

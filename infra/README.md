# Deploy WarmRoute in Mumbai

The SAM stack warmroute-demo creates a public HTTP API, a Node 22 Lambda,
its execution role and log group, a DynamoDB table, and a one-minute
EventBridge schedule. The account needs permission to create these resources
and the SAM deployment bucket. Usage can consume AWS credits.

## From the repository

Run `npm install` and `npm test` in backend/. With AWS CLI and SAM CLI signed in,
run `bash infra/deploy.sh` from the repository root. This deploys the compiled
JavaScript directly and prints the base URL after CloudFormation finishes.

## From AWS CloudShell

After compiling locally run `python -B infra/package.py` from the repository
root. Upload only infra/warmroute-cloudshell.zip to an empty CloudShell
working directory. The ZIP contains the compiled handler, compiled contract,
smoke scripts, template and deploy script. It contains no credentials.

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

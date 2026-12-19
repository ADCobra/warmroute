#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export AWS_REGION=ap-south-1 AWS_DEFAULT_REGION=ap-south-1 SAM_CLI_TELEMETRY=0
test -f ../backend/dist-lambda/handler.js || (cd ../backend && npm install && npm test && npm run bundle)
sam validate --template-file template.yaml --region "$AWS_REGION"
sam deploy --template-file template.yaml --stack-name warmroute-demo --resolve-s3 \
  --region "$AWS_REGION" --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset --no-confirm-changeset
url=$(aws cloudformation describe-stacks --stack-name warmroute-demo --region "$AWS_REGION" \
  --query 'Stacks[0].Outputs[?OutputKey==`ApiUrl`].OutputValue | [0]' --output text)
echo "API URL: $url"
curl -fsS --retry 3 "$url/state" | python3 -c 'import sys,json; s=json.load(sys.stdin); print(len(s["shelters"]), "shelters,",len(s["bundles"]), "bundles,",s["forecast"])'

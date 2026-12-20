#!/usr/bin/env bash
# Deploys WarmRoute: every cell of one environment (infra/environments.json), then the web app.
#   bash infra/deploy.sh                 the demo (one cell, no sign-in)
#   bash infra/deploy.sh prod            every production cell, one after another
#   bash infra/deploy.sh prod jh-1       one cell; the web app is left alone
#   DRY_RUN=1 bash infra/deploy.sh prod  only print what would be deployed
#   ALERT_EMAIL=...   low-stock, ops and budget emails      BUDGET_USD=50   monthly budget alert
set -euo pipefail
cd "$(dirname "$0")"
export SAM_CLI_TELEMETRY=0
ENVIRONMENT=${1:-demo}; ONLY=${2:-}
plan=$(python3 plan.py "$ENVIRONMENT" "$ONLY")
echo "$plan" | while IFS='|' read -r id region standby tenants edge _; do
  echo "Cell $id: $tenants in $region (standby: $standby, edge cache: $edge)"
done
[ -z "${DRY_RUN:-}" ] || exit 0
newest=$(find ../backend/src ../shared -name '*.ts' -newer ../backend/dist-lambda/optimiser.js 2>/dev/null | head -1 || true)
if [ ! -f ../backend/dist-lambda/optimiser.js ] || [ -n "$newest" ]; then (cd ../backend && npm ci && npm test && npm run bundle); fi

stack_name() { [ "$ENVIRONMENT" = demo ] && echo warmroute-demo || echo "warmroute-$ENVIRONMENT-$1"; }
out() { # stack region key
  aws cloudformation describe-stacks --stack-name "$1" --region "$2" --query "Stacks[0].Outputs[?OutputKey==\`$3\`].OutputValue | [0]" --output text; }
deploy() { # stack region cell template parameters...
  local stack=$1 region=$2 cell=$3 template=$4; shift 4
  sam deploy --template-file "$template" --stack-name "$stack" --resolve-s3 --region "$region" --capabilities CAPABILITY_IAM \
    --no-fail-on-empty-changeset --no-confirm-changeset --tags "Project=warmroute" "Stage=$ENVIRONMENT" "Cell=$cell" --parameter-overrides "$@" </dev/null; }
# A new AWS account gets some services hours or days late. The demo leaves those out; run this again later to add them.
missing() { # region aws-command...
  local region=$1; shift
  local answer; answer=$(aws "$@" --region "$region" 2>&1 >/dev/null </dev/null) && return 1
  [[ $answer == *SubscriptionRequiredException* ]]; }
# The webhook secret is created once, here, and never printed or stored in the template.
secret() { # region value-or-empty
  local name=/warmroute/$ENVIRONMENT/webhook
  aws ssm get-parameter --name "$name" --region "$1" >/dev/null 2>&1 </dev/null && return
  umask 077; local file; file=$(mktemp)
  python3 -c 'import json,sys; print(json.dumps({"Name": sys.argv[1], "Type": "SecureString", "Value": sys.stdin.read().strip()}))' "$name" > "$file"
  aws ssm put-parameter --region "$1" --cli-input-json "file://$file" >/dev/null </dev/null; rm -f "$file"; }

cells_json='{}'; first=
while IFS='|' read -r id region standby tenants edge parameters; do
  stack=$(stack_name "$id"); template=template.yaml
  case " $parameters " in *" AuthMode=demo "*)
    template=template.demo.yaml; canary=
    if missing "$region" deploy list-applications; then canary=--no-canary; echo "CodeDeploy is not ready in this account: no gradual rollouts for now"; fi
    if missing "$region" firehose list-delivery-streams; then parameters="$parameters LakeStreaming=no"; echo "Firehose is not ready in this account: no data lake for now"; fi
    python3 open_demo.py $canary;;
  esac
  sam validate --template-file "$template" --region "$region" </dev/null
  # shellcheck disable=SC2206
  common=($parameters "CellId=$id" "CellTenants=$tenants" ${ALERT_EMAIL:+"AlertEmail=$ALERT_EMAIL"})
  if [ "$ENVIRONMENT" != demo ]; then
    value=$(aws ssm get-parameter --name "/warmroute/$ENVIRONMENT/webhook" --with-decryption --region "$region" --query Parameter.Value --output text 2>/dev/null </dev/null || openssl rand -hex 32)
    printf %s "$value" | secret "$region"; [ "$standby" = - ] || printf %s "$value" | secret "$standby"; unset value
    common+=("IntegrationSecretParam=/warmroute/$ENVIRONMENT/webhook")
  fi
  replica=(); [ "$standby" = - ] || replica=("StandbyRegion=$standby")
  deploy "$stack" "$region" "$id" "$template" "${common[@]}" ${replica[@]+"${replica[@]}"}
  host=$(out "$stack" "$region" ApiHost)
  curl -fsS --retry 5 "https://$host/open/v1/status"; echo
  standby_host=
  if [ "$standby" != - ]; then
    table=$(out "$stack" "$region" TableName)
    stream=$(aws dynamodb describe-table --table-name "$table" --region "$standby" --query Table.LatestStreamArn --output text </dev/null)
    deploy "$stack-standby" "$standby" "$id" "$template" "${common[@]}" Role=standby Active=no "ReplicaTableName=$table" "ReplicaStreamArn=$stream" "PrimaryFieldKeyArn=$(out "$stack" "$region" FieldKeyArn)"
    standby_host=$(out "$stack-standby" "$standby" ApiHost)
  fi
  if [ "$edge" = edge ]; then
    deploy "$stack-edge" "$region" "$id" edge.yaml "PrimaryApiHost=$host" ${standby_host:+"StandbyApiHost=$standby_host"}
    echo "Public data: $(out "$stack-edge" "$region" EdgeUrl)"
  fi
  cells_json=$(python3 -c 'import json,sys; c=json.loads(sys.argv[1]); [c.__setitem__(t, {"api": "https://"+sys.argv[3], "ws": sys.argv[4]}) for t in sys.argv[2].split(",")]; print(json.dumps(c))' \
    "$cells_json" "$tenants" "$host" "$(out "$stack" "$region" WebSocketUrl)")
  [ -n "$first" ] || first="$stack|$region"
done <<< "$plan"
[ -z "$ONLY" ] || exit 0

# One web app for all cells, in a stack of its own. It finds each city's cell from VITE_CELLS.
IFS='|' read -r stack region <<< "$first"
web=$(stack_name web); [ "$ENVIRONMENT" != demo ] || web=warmroute-demo-web
deploy "$web" "$region" web web.yaml "MonthlyBudgetUsd=${BUDGET_USD:-0}" ${ALERT_EMAIL:+"AlertEmail=$ALERT_EMAIL"}
maps_key=$(aws location describe-key --key-name "$(out "$web" "$region" MapsKeyName)" --region "$region" --query Key --output text)
(cd ../frontend && npm ci && VITE_API_URL="https://$(out "$stack" "$region" ApiHost)" VITE_WS_URL="$(out "$stack" "$region" WebSocketUrl)" \
  VITE_CELLS="$cells_json" VITE_LOCATION_API_KEY="$maps_key" VITE_AWS_REGION="$region" npm run build)
app=$(out "$web" "$region" AmplifyAppId); zip_path=$(mktemp -d)/web.zip
(cd ../frontend/dist && zip -qr "$zip_path" .)
read -r job upload < <(aws amplify create-deployment --app-id "$app" --branch-name main --region "$region" --query '[jobId, zipUploadUrl]' --output text)
curl -fsS -X PUT -H 'content-type: application/zip' --upload-file "$zip_path" "$upload"
aws amplify start-deployment --app-id "$app" --branch-name main --job-id "$job" --region "$region" >/dev/null
echo "Web app: $(out "$web" "$region" WebUrl)"

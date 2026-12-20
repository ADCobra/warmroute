#!/usr/bin/env bash
# Moves one cell to its standby region, or back. Read docs/runbooks/region-failover.md first.
#   bash infra/failover.sh prod jh-1 standby     run the cell in Hyderabad
#   bash infra/failover.sh prod jh-1 primary     go back to Mumbai
set -euo pipefail
cd "$(dirname "$0")"
env=${1:?environment}; cell=${2:?cell}; to=${3:?standby or primary}
IFS='|' read -r _ primary standby _ < <(python3 plan.py "$env" "$cell")
[ "$standby" != - ] || { echo "$cell has no standby region"; exit 1; }
stack=warmroute-$env-$cell
active() { # stack region yes|no: changes only the Active parameter, on the template already deployed
  local keep
  keep=$(aws cloudformation describe-stacks --stack-name "$1" --region "$2" --query 'Stacks[0].Parameters[].ParameterKey' --output text | tr '\t' '\n' | grep -v '^Active$' | sed 's/.*/ParameterKey=&,UsePreviousValue=true/')
  # shellcheck disable=SC2086
  aws cloudformation update-stack --stack-name "$1" --region "$2" --use-previous-template --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND \
    --parameters ParameterKey=Active,ParameterValue="$3" $keep >/dev/null
  aws cloudformation wait stack-update-complete --stack-name "$1" --region "$2"; }
if [ "$to" = standby ]; then
  active "$stack-standby" "$standby" yes
  echo "The optimiser, live updates and schedules now run in $standby."
  active "$stack" "$primary" no || echo "Could not switch off $primary (expected while the region is down). Do it before sending traffic back."
elif [ "$to" = primary ]; then
  active "$stack" "$primary" yes
  active "$stack-standby" "$standby" no
  echo "$cell runs in $primary again."
else echo "Say standby or primary"; exit 1; fi

# Reads the real AWS data shown in the "live" scene. Run: FILM_WORK=video/work bash video/awsdata.sh
export AWS_PROFILE=warmroute AWS_REGION=ap-south-1 AWS_PAGER=""
A=https://6nhc97y0lj.execute-api.ap-south-1.amazonaws.com; BOX=filmdb$RANDOM
curl -s $A/state -H "x-warmroute-sandbox: $BOX" >/dev/null
curl -s -XPOST $A/bundles/B1/claim -H "x-warmroute-sandbox: $BOX" -H 'content-type: application/json' -d "{\"volunteerId\":\"vol-riya\",\"requestId\":\"$(uuidgen)\"}" >/dev/null
T=$(aws dynamodb list-tables --query 'TableNames[?contains(@,`ReliefTable`)]|[0]' --output text)
aws dynamodb scan --table-name $T --filter-expression 'contains(pk,:b) and sk=:k' --expression-attribute-values "{\":b\":{\"S\":\"$BOX\"},\":k\":{\"S\":\"BUNDLE#B1\"}}" --output json --query Items > $FILM_WORK/item.json
aws events list-rules --query 'Rules[].[Name,ScheduleExpression,State]' --output json > $FILM_WORK/rules.json
aws cloudwatch describe-alarms --query 'MetricAlarms[].[AlarmName,StateValue]' --output json > $FILM_WORK/alarms.json
F=$(aws lambda list-functions --query 'Functions[?contains(FunctionName,`WarmRoute-`)]|[0].FunctionName' --output text)
g(){ aws cloudwatch get-metric-widget-image --output-format png --query MetricWidgetImage --output text --metric-widget "$2" | base64 -d > $FILM_WORK/$1.png; }
g calls "{\"width\":786,\"height\":340,\"start\":\"-PT1H\",\"period\":60,\"stat\":\"Sum\",\"title\":\"Lambda: requests per minute\",\"metrics\":[[\"AWS/Lambda\",\"Invocations\",\"FunctionName\",\"$F\",{\"label\":\"Invocations\",\"color\":\"#ed7100\"}],[\".\",\"Errors\",\".\",\".\",{\"label\":\"Errors\",\"color\":\"#d62728\"}]]}"

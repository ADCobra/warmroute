# Something in the dead-letter queue

**Trigger:** `DeadLetterAlarm` (queue depth > 0).

1. `aws sqs receive-message --queue-url <DeadLetterQueueUrl> --max-number-of-messages 10`
2. Identify the kind:
   - **Evening forecast job failed** (`{"job":"forecast-check"}`): run it now: `aws lambda invoke --function-name <WarmRoute>:live --payload '{"job":"forecast-check"}' out.json`.
   - **Low-stock alert SNS refused** (`type: "low-stock-alert"`): read the shelters from the message and tell coordinators by phone; check the SNS topic's subscriptions.
   - **Projector record failed** (stream batch info): the state is safe in the table; rebuild the read models ([replay-recovery](replay-recovery.md)).
3. Delete each message once handled.
4. **Done when** the queue is empty and the alarm is OK.

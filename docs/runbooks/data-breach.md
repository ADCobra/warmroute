# Personal data was exposed

**Trigger:** someone reports seeing data they should not see, or a key, a token or a webhook secret has leaked.

Fill in before real use: who decides, who writes to the Data Protection Board, and their phone numbers.

1. Write down the time you learned of it. Legal deadlines count from then.
2. **Stop it.** Leaked webhook secret: remove the webhook and add it again. Leaked sign-in: disable that user in Cognito. Leaked AWS access: revoke the role's sessions in IAM.
3. **Find out what was seen.** Check the journal (`GET /events`) for opened originals, CloudTrail for KMS use, and the request logs. Request logs are kept for only 7 days, so export them now.
4. **Tell people.** Once the DPDP Act's main duties apply (May 2027), the people affected and the Data Protection Board must be told without delay, and the Board gets details within 72 hours. Until then, take legal advice; telling people early is still right. See [the privacy note](../privacy-dpdp.md).
5. Record what happened and what will change.
6. **Done when** the way in is closed, everyone affected has been told, and the report is filed.

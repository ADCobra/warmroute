# Privacy and the DPDP Act

A working note on how WarmRoute handles personal data under India's Digital Personal Data Protection Act, 2023 and the 2025 Rules. It is not legal advice, and a lawyer should read it before real use. Nothing here has run on a real AWS account yet.

## What is kept

| About | Kept | How long |
|---|---|---|
| Shelter residents | Counts of adults, children and elderly people. No names | While the city uses WarmRoute |
| Check-in messages | Numbers, and a copy with unknown words masked | With the plan and its journal |
| Original message | Encrypted on its own with AWS KMS | Until a coordinator answers, one day at most |
| Caller's number | Masked | With the check-in |
| Volunteers | First name, location, vehicle, hours | Until they ask to be erased |
| Delivery photos | Private S3 bucket | 7 days |
| Journal | Who did what and when | 90 days |

The data lake gets ids, counts and times, without names or message text. Code: `shared/engine/privacy.ts`, `backend/src/projector.ts`.

## How the main duties are met

| Duty | Today | Still missing |
|---|---|---|
| Notice in plain language | `#/privacy`, in English and Hindi | A named contact; notice at volunteer sign-up |
| Consent and withdrawal | Erase button for volunteers | A recorded consent at sign-up |
| Collect only what is needed | Masking before saving; answers trimmed by role | Photos can show faces; volunteers need guidance |
| Security safeguards | KMS field encryption, encryption at rest, roles, logged access to originals | A test on a real account |
| Erasure | Name and place removed from the plan and its activity list | Journal summaries keep the name for up to 90 days |
| Access and correction | Through the coordinator | A self-service page |
| Breach notice | [A breach runbook](runbooks/data-breach.md) | Named contacts, and a rehearsal |
| Children | Only counted | An age check for volunteers under 18, who need verifiable parental consent |
| Logs kept for one year | Application logs are kept 7 days, the journal 90 days | Longer retention before the main duties start |

## Dates

The Rules were notified in mid-November 2025. The Board and definitions applied at once, consent managers follow after one year, and the main duties after 18 months, in May 2027. A breach must be reported to the Board and to the people affected without delay, with details to the Board within 72 hours.

Sources: [Khaitan & Co on the 2025 Rules](https://www.khaitanco.com/sites/default/files/2025-11/ERGO%20-%20Digital%20Personal%20%20Data%20Protection%20Rules%20-%2015%20November%202025.pdf), [the Rules, Delhi government copy](https://it.delhi.gov.in/sites/default/files/IT/generic_multiple_files/annexure-i.pdf).

# 22. The chat helper only reads

Status: Accepted

## Context

People ask the same questions all night: what is short at Kokar, where is B1, how do I cancel. Finding the right page takes time on a cold phone. A chatbot can help, but a wrong number or an unwanted change does harm, and the demo has no sign-in, so anyone could run up the model bill.

## Decision

- `POST /assistant` answers questions about tonight and about using the app. It has no tool that changes anything.
- The state is cut down to what the caller's role may see before anything else happens.
- Two answerers share the same facts (`shared/engine/assistant.ts`). Fixed rules work in the browser demo, on the local server and without signal. On AWS, Claude Haiku on Amazon Bedrock answers first, through read-only tools.
- A number of 10 or more that no tool, help note or question contains sends the answer back once. After that, and on any error or after 20 seconds, the rules answer.
- Volunteers' names, phone numbers and email addresses are masked before a question reaches the model.
- Questions are not stored. Each city may use the model for 300 questions a day (`AssistantDailyLimit`); then the rules answer.
- A question about someone in danger gets 112 and 108 at once, without asking a model.

## Consequences

- The helper always replies, and the reply says whether Claude or the rules wrote it.
- The rules know a fixed list of questions. For anything else they say so and suggest what to ask.
- The number check catches invented figures, not a correct figure used in the wrong sentence, so the app asks people to check important numbers.
- The daily count is approximate: two questions at the same moment may count as one.

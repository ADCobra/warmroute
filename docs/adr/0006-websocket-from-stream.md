# 0006. Real-time updates pushed from the DynamoDB Stream

**Status:** Accepted · 2026-12-19, amended the same day (see the end)

## Context
Phones polled `/state` every 2 seconds: wasteful, and still up to 2 seconds late. AppSync subscriptions and API Gateway WebSockets both work; AppSync would add a GraphQL schema next to the REST API.

## Decision
An API Gateway **WebSocket API** stores each connection under its demo's key. The **projector** (already reading the Stream for the journal) posts a small `changed` message to every connection on that demo after each committed write; phones then fetch `/state`. Gone connections (410) are deleted. Without `VITE_WS_URL`, or when the socket drops, the app falls back to polling. In the browser mock, a `BroadcastChannel` plays the same role between tabs.

## Consequences
- Updates arrive in well under a second, and only when something changed.
- Messages carry no data, so authorisation stays on the REST API.
- A slow 15-second refresh remains, to notice claims that time out without a write.

## Amendment: messages carry the change
Refetching `/state` (about 14 KB) after every message was most of the traffic. The projector now sends only the items that changed, about 1 KB, and the screen merges them. After a reset, a gap or a message it cannot merge, the screen fetches once. A hidden screen disconnects after a minute.

Because messages now carry data, a connection needs a Cognito ID token when sign-in is on, and it joins the city named in that token. The token is in the URL, since browsers cannot set headers on a WebSocket. It lasts an hour and is not logged by our code.

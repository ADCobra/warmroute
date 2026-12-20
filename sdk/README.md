# WarmRoute SDK

A TypeScript client for the WarmRoute API, generated from [`docs/openapi.yaml`](../docs/openapi.yaml). Needs Node 20 or newer, or a browser. It is **not on npm yet**: build it here and install the folder.

```bash
cd sdk && npm install && npm run build
npm install /path/to/warmroute/sdk      # in your own project
```

```ts
import { WarmRoute, WarmRouteError } from '@warmroute/sdk';

const warmroute = new WarmRoute({ baseUrl: 'http://127.0.0.1:8787', demo: { role: 'coordinator', sandbox: 'my-test' } });
const state = await warmroute.getState();
await warmroute.recordDonation('sh-a', { item: 'blanket', quantity: 20 });
```

With sign-in on, pass `token` instead of `demo`: a Cognito id token, or a function that returns one.

Every change carries a `requestId` that stays the same on each retry, so a lost answer never counts a donation twice. Network errors, 429 and 5xx are tried 3 more times. Other errors throw a `WarmRouteError` with `status`, `code` and `details`.

## Webhooks

`verifyWebhook(secret, headers, body)` checks the signature and returns the event. Pass the raw body, before `JSON.parse`. The same event can arrive twice, so remember its `id`. [`examples/receiver.mjs`](examples/receiver.mjs) is a small working receiver.

## After changing the API

Edit `docs/openapi.yaml`, then run `npm run generate` and `npm test`. `npm run check` fails when the client no longer matches the file.

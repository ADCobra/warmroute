# 0012. CloudFront serves the public data

**Status:** Accepted · 2026-12-19

## Context
Open data and the status page can be read by anyone, any number of times: news sites, district offices, other apps. That traffic should not reach the API that volunteers depend on.

## Decision
`infra/edge.yaml` puts CloudFront in front of `/open/*` and `/tenants` only. The cache key is the path and the city. Cookies, sign-in and sandbox names are not forwarded, so nothing private can be cached. Shelter data is kept for 60 seconds and the status for 15. If Mumbai answers with a 5xx, CloudFront asks the standby, and it may serve an hour-old copy if neither answers. Responses are compressed with Brotli.

The web app stays on Amplify Hosting, which already runs on CloudFront. Files with a hash in their name are cached for a year.

## Consequences
- A popular city costs at most one API request a minute per edge location.
- Public numbers can be a minute old.
- Claims and the live state never go through this cache.

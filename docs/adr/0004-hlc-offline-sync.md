# 0004. Hybrid logical clocks and server-side rules for offline sync

**Status:** Accepted · 2026-12-19

## Context
Volunteers on the city's edge lose signal for minutes. Their taps (claim, pick-up, delivery, cancel) must survive, be applied once, in the order they happened, and must never let two people end up with one bundle. Pure CRDTs merge without coordination, but a claim is inherently a consensus decision (one winner), so it cannot be a CRDT.

## Decision
- Each tap carries an idempotency key and a **hybrid logical clock** (wall ms, counter, device). The phone sends its queue as one `POST /sync`; the server applies it in clock order through the normal engine.
- **Headcounts** are a last-writer-wins register by HLC (`Shelter.headcountClock`), so check-ins converge in any delivery order.
- **Claims** stay a single-winner decision on the server. Conflict rules for taps made offline:
  - *lost race*: someone claimed first; answer with the nearest alternative bundle; later taps on that bundle are *superseded*.
  - *facts beat plans*: a pick-up or delivery whose claim expired offline is accepted if nobody else took the bundle (the server re-claims, picks up and delivers, and says so: *reconciled*).
  - a cancel for a claim that already ended is *superseded*; a tap already recorded is a *duplicate*.

## Consequences
- The volunteer gets a clear answer per tap. The coordinator never sees a bundle with two owners.
- A property test checks that headcounts converge for random orders; the sync test covers each rule.
- Clock skew only affects ordering within one phone's batch and LWW ties; the server's own clock still decides claim expiry.

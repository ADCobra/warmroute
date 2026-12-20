# Formal model of the claim protocol

`ClaimProtocol.tla` models phones that read the snapshot, try one conditional write, lose acknowledgements and retry with the same request id. Invariants: `NoDoubleClaim`, `WinnerOwns`, `OneWrite`; liveness: `AllAnswered`.

Run it with TLC (needs Java):

```bash
java -cp tla2tools.jar tlc2.TLC -config ClaimProtocol.cfg ClaimProtocol.tla
```

The same state machine is model-checked exhaustively on every test run, without Java, in [`shared/engine/modelcheck.ts`](../shared/engine/modelcheck.ts) (used by [`backend/test/model.test.ts`](../backend/test/model.test.ts) and by **More → Reliability** in the app). A mutation that drops the revision condition is checked too, and the checker returns the interleaving that double-claims.

A property test in the same file runs the real engine with random schedules and lost replies and checks for exactly one winner.

--------------------------- MODULE ClaimProtocol ---------------------------
(*
 WarmRoute claim protocol, as implemented in shared/engine/service.ts and
 backend/src/store.ts. One bundle, several volunteers' phones. Each phone:

   1. reads the snapshot (revision, owner) and its idempotency receipt,
   2. if a receipt exists, answers from it (a retried request);
      else if the bundle is taken, answers "already claimed";
      else tries ONE conditional write:
        "revision is still r AND no receipt for my request" ->
        set owner := me, revision := r + 1, store receipt.
   3. A failed condition means someone wrote first: go back to 1.
   4. The network may lose the reply to a committed write (LostAck):
      the phone retries the SAME request id from step 1.

 Safety: a bundle is never double-claimed. Every phone that is told
 "you have it" is the owner, and the owner never changes while claimed.
 Run with TLC: tlc ClaimProtocol.tla -config ClaimProtocol.cfg
*)
EXTENDS Naturals, FiniteSets

CONSTANTS Phones, MaxLostAcks

VARIABLES
  revision,   \* snapshot revision in DynamoDB
  owner,      \* "none" or the phone holding the claim
  receipts,   \* request ids with an idempotency receipt
  pc,         \* per phone: "read" | "write" | "won" | "lost"
  seen,       \* per phone: revision it read
  lost        \* lost acknowledgements so far

vars == <<revision, owner, receipts, pc, seen, lost>>

Init ==
  /\ revision = 0
  /\ owner = "none"
  /\ receipts = {}
  /\ pc = [p \in Phones |-> "read"]
  /\ seen = [p \in Phones |-> 0]
  /\ lost = 0

Read(p) ==
  /\ pc[p] = "read"
  /\ IF p \in receipts THEN pc' = [pc EXCEPT ![p] = IF owner = p THEN "won" ELSE "lost"]
     ELSE IF owner # "none" THEN pc' = [pc EXCEPT ![p] = "lost"]
     ELSE pc' = [pc EXCEPT ![p] = "write"]
  /\ seen' = [seen EXCEPT ![p] = revision]
  /\ UNCHANGED <<revision, owner, receipts, lost>>

\* The conditional write succeeds and the reply arrives.
WriteOk(p) ==
  /\ pc[p] = "write"
  /\ seen[p] = revision /\ p \notin receipts
  /\ revision' = revision + 1
  /\ owner' = p
  /\ receipts' = receipts \cup {p}
  /\ pc' = [pc EXCEPT ![p] = "won"]
  /\ UNCHANGED <<seen, lost>>

\* The write commits but the reply is lost: the phone retries the same request.
WriteLostAck(p) ==
  /\ pc[p] = "write" /\ lost < MaxLostAcks
  /\ seen[p] = revision /\ p \notin receipts
  /\ revision' = revision + 1
  /\ owner' = p
  /\ receipts' = receipts \cup {p}
  /\ pc' = [pc EXCEPT ![p] = "read"]
  /\ lost' = lost + 1
  /\ UNCHANGED seen

\* Someone else wrote first: the condition fails and the phone re-reads.
WriteConflict(p) ==
  /\ pc[p] = "write"
  /\ (seen[p] # revision \/ p \in receipts)
  /\ pc' = [pc EXCEPT ![p] = "read"]
  /\ UNCHANGED <<revision, owner, receipts, seen, lost>>

Next == \E p \in Phones : Read(p) \/ WriteOk(p) \/ WriteLostAck(p) \/ WriteConflict(p)

Spec == Init /\ [][Next]_vars /\ WF_vars(Next)

TypeOK ==
  /\ owner \in Phones \cup {"none"}
  /\ pc \in [Phones -> {"read", "write", "won", "lost"}]
  /\ receipts \subseteq Phones

\* At most one phone is ever told it won, and it is the owner.
NoDoubleClaim == \A p, q \in Phones : (pc[p] = "won" /\ pc[q] = "won") => p = q
WinnerOwns == \A p \in Phones : pc[p] = "won" => owner = p
\* Exactly one committed write: the claim is recorded once, retries included.
OneWrite == revision <= 1

\* Liveness: every phone gets an answer.
AllAnswered == <>(\A p \in Phones : pc[p] \in {"won", "lost"})
=============================================================================

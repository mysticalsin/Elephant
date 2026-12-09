--------------------------- MODULE ElephantLease ---------------------------
(*
 * Formal TLA+ specification of Elephant's expiring SQLite upgrade lease
 * (apps/api/src/gtm-embedded/store.ts: acquireExpiringLock,
 * waitForSeedCompletion, releaseLock, and runInitialize).
 *
 * Faithfully models the actual SQLite statement interleavings in `store.ts`:
 *   1. `getMeta('_upgrade_v7_lock')` + staleness check (`parsedTs < now - TTL`)
 *   2. Compare-and-swap stale cleanup:
 *      `DELETE FROM _gtm_edge_meta WHERE tenant_id = ? AND key = ? AND value = ?`
 *   3. Atomic lock acquisition:
 *      `INSERT OR IGNORE INTO _gtm_edge_meta (tenant_id, key, value) VALUES (...)`
 *   4. `waitForSeedCompletion` polling loop on `_seeded` and `_upgrade_v7_lock`
 *   5. `upgradeFn()` + `setMeta('_seeded', 'v7')` followed by `finally { releaseLock }`
 *   6. Isolate crashes/evictions at any non-terminal point, including while
 *      holding the lease (leaving a stale lock row until `clock >= leaseExpiresAt`).
 *
 * Bounded model parameters (configured in ElephantLease.cfg):
 *   - 3 concurrent Cloudflare Worker isolates: Workers = {w1, w2, w3}
 *   - Discrete logical clock bounded by MAX_TIME = 6, LEASE_TTL = 2
 *   - Lease-validity assumption: a live isolate executing "upgrading" completes
 *     or crashes before `clock` reaches `leaseExpiresAt`.
 *)
EXTENDS Naturals, FiniteSets

CONSTANTS
    Workers,    \* Set of concurrent isolate worker IDs, e.g. {w1, w2, w3}
    MAX_TIME,   \* Discrete logical clock upper bound (e.g. 6)
    LEASE_TTL,  \* Lease validity duration in discrete ticks (e.g. 2)
    NONE        \* Sentinel model value indicating no active lock row

VARIABLES
    state,          \* [Workers -> WorkerStates]
    version,        \* "_seeded" metadata value in {"v6", "v7"}
    leaseHolder,    \* Current lock row owner in Workers \cup {NONE}
    leaseStart,     \* Stored timestamp value in _gtm_edge_meta (0 when NONE)
    leaseExpiresAt, \* Expiry tick (leaseStart + LEASE_TTL, or 0 when NONE)
    observedTs,     \* [Workers -> 0..MAX_TIME]: timestamp read before CAS delete
    clock,          \* Discrete logical clock in 0..MAX_TIME
    everUpgraded    \* Ghost history flag: TRUE iff "v7" has ever been committed

vars == <<
    state,
    version,
    leaseHolder,
    leaseStart,
    leaseExpiresAt,
    observedTs,
    clock,
    everUpgraded
>>

WorkerStates == {
    "idle",
    "waiting",
    "reclaiming",
    "inserting",
    "upgrading",
    "releasing",
    "done",
    "crashed"
}

Versions        == {"v6", "v7"}
LiveWorkers     == {w \in Workers : state[w] # "crashed"}
ActiveUpgraders == {w \in Workers : state[w] = "upgrading"}

-----------------------------------------------------------------------------
(* Type invariant *)
TypeOK ==
    /\ state \in [Workers -> WorkerStates]
    /\ version \in Versions
    /\ leaseHolder \in Workers \cup {NONE}
    /\ leaseStart \in 0..MAX_TIME
    /\ leaseExpiresAt \in 0..MAX_TIME
    /\ observedTs \in [Workers -> 0..MAX_TIME]
    /\ clock \in 0..MAX_TIME
    /\ everUpgraded \in BOOLEAN
    /\ (leaseHolder = NONE) => (leaseStart = 0 /\ leaseExpiresAt = 0)
    /\ (leaseHolder # NONE) => (leaseExpiresAt = leaseStart + LEASE_TTL)

(*
 * Safety Invariant 1 - Live Mutual Exclusion:
 * At most one non-crashed worker is simultaneously in the "upgrading" critical
 * section. When an isolate crashes while upgrading, its state becomes "crashed"
 * while leaving the SQLite lease row stale until clock >= leaseExpiresAt, after
 * which a live isolate can safely CAS-delete and reclaim the lease.
 *)
MutualExclusion ==
    Cardinality(ActiveUpgraders) <= 1

(*
 * Safety Invariant 2 - Version Monotonicity:
 * Once `_seeded` transitions from "v6" to "v7", it never reverts to "v6".
 *)
VersionMonotonic ==
    everUpgraded => (version = "v7")

-----------------------------------------------------------------------------
Init ==
    /\ state = [w \in Workers |-> "idle"]
    /\ version = "v6"
    /\ leaseHolder = NONE
    /\ leaseStart = 0
    /\ leaseExpiresAt = 0
    /\ observedTs = [w \in Workers |-> 0]
    /\ clock = 0
    /\ everUpgraded = FALSE

(*
 * `acquireExpiringLock` fast path (no existing lock row):
 * `getMeta` sees null and `INSERT OR IGNORE` atomically acquires the lease
 * with timestamp `clock` (expires at `clock + LEASE_TTL`).
 *)
AcquireExpiringLock(w) ==
    /\ version = "v6"
    /\ state[w] \in {"idle", "waiting"}
    /\ leaseHolder = NONE
    /\ clock + LEASE_TTL <= MAX_TIME
    /\ state' = [state EXCEPT ![w] = "upgrading"]
    /\ leaseHolder' = w
    /\ leaseStart' = clock
    /\ leaseExpiresAt' = clock + LEASE_TTL
    /\ observedTs' = [observedTs EXCEPT ![w] = 0]
    /\ UNCHANGED <<version, clock, everUpgraded>>

(*
 * `acquireExpiringLock` step 1 (stale lease observation):
 * Worker reads existing lock timestamp `leaseStart` via `getMeta` and detects
 * `clock >= leaseExpiresAt` (stale lease left by an evicted isolate).
 *)
ObserveStaleLease(w) ==
    /\ version = "v6"
    /\ state[w] \in {"idle", "waiting"}
    /\ leaseHolder # NONE
    /\ clock >= leaseExpiresAt
    /\ state' = [state EXCEPT ![w] = "reclaiming"]
    /\ observedTs' = [observedTs EXCEPT ![w] = leaseStart]
    /\ UNCHANGED <<version, leaseHolder, leaseStart, leaseExpiresAt, clock, everUpgraded>>

(*
 * `acquireExpiringLock` step 2 (CAS stale delete):
 * Executes `DELETE FROM _gtm_edge_meta WHERE tenant_id = ? AND key = ? AND value = ?`
 * using `observedTs[w]`. Only deletes the row if its stored timestamp still
 * matches `observedTs[w]`; if a peer already reclaimed a newer lease, the CAS
 * delete is a safe no-op that never clobbers the peer's fresh lease.
 *)
DeleteStaleLockCAS(w) ==
    /\ version = "v6"
    /\ state[w] = "reclaiming"
    /\ IF leaseHolder # NONE /\ leaseStart = observedTs[w]
          THEN /\ leaseHolder' = NONE
               /\ leaseStart' = 0
               /\ leaseExpiresAt' = 0
          ELSE UNCHANGED <<leaseHolder, leaseStart, leaseExpiresAt>>
    /\ state' = [state EXCEPT ![w] = "inserting"]
    /\ observedTs' = [observedTs EXCEPT ![w] = 0]
    /\ UNCHANGED <<version, clock, everUpgraded>>

(*
 * `acquireExpiringLock` step 3 (`INSERT OR IGNORE`):
 * If the lock row is absent, atomically inserts a new lease for worker `w`;
 * otherwise (`changes = 0`), falls back to `waitForSeedCompletion`.
 *)
InsertOrIgnoreLock(w) ==
    /\ version = "v6"
    /\ state[w] = "inserting"
    /\ IF leaseHolder = NONE /\ clock + LEASE_TTL <= MAX_TIME
          THEN /\ leaseHolder' = w
               /\ leaseStart' = clock
               /\ leaseExpiresAt' = clock + LEASE_TTL
               /\ state' = [state EXCEPT ![w] = "upgrading"]
          ELSE /\ UNCHANGED <<leaseHolder, leaseStart, leaseExpiresAt>>
               /\ state' = [state EXCEPT ![w] = "waiting"]
    /\ UNCHANGED <<version, observedTs, clock, everUpgraded>>

(*
 * `waitForSeedCompletion`:
 * `acquireExpiringLock` saw an active unexpired lease (`clock < leaseExpiresAt`)
 * and returned false; worker waits while polling `_seeded` and `_upgrade_v7_lock`.
 *)
WaitForSeedCompletion(w) ==
    /\ version = "v6"
    /\ state[w] = "idle"
    /\ leaseHolder # NONE
    /\ clock < leaseExpiresAt
    /\ state' = [state EXCEPT ![w] = "waiting"]
    /\ UNCHANGED <<version, leaseHolder, leaseStart, leaseExpiresAt, observedTs, clock, everUpgraded>>

(*
 * Upgrade execution + `setMeta(d1, tenantId, "_seeded", "v7")`:
 * The live worker holding the active lease finishes `upgradeFn()` and commits
 * `_seeded = "v7"`, then proceeds to `finally { releaseLock(...) }`.
 *)
CompleteUpgrade(w) ==
    /\ state[w] = "upgrading"
    /\ leaseHolder = w
    /\ clock < leaseExpiresAt
    /\ version' = "v7"
    /\ everUpgraded' = TRUE
    /\ state' = [state EXCEPT ![w] = "releasing"]
    /\ UNCHANGED <<leaseHolder, leaseStart, leaseExpiresAt, observedTs, clock>>

(*
 * `releaseLock`:
 * Runs in `finally` to delete `_upgrade_v7_lock` from `_gtm_edge_meta`.
 *)
ReleaseLock(w) ==
    /\ state[w] = "releasing"
    /\ leaseHolder' = IF leaseHolder = w THEN NONE ELSE leaseHolder
    /\ leaseStart' = IF leaseHolder = w THEN 0 ELSE leaseStart
    /\ leaseExpiresAt' = IF leaseHolder = w THEN 0 ELSE leaseExpiresAt
    /\ state' = [state EXCEPT ![w] = "done"]
    /\ UNCHANGED <<version, observedTs, clock, everUpgraded>>

(*
 * Fast-path / poll exit (`if (seeded === SEED_VERSION) return`):
 * Any non-releasing live worker observing `_seeded = "v7"` finishes cleanly,
 * even if the upgrader crashed between `setMeta` and `releaseLock`.
 *)
ObserveUpgraded(w) ==
    /\ version = "v7"
    /\ state[w] \in {"idle", "waiting", "reclaiming", "inserting"}
    /\ state' = [state EXCEPT ![w] = "done"]
    /\ observedTs' = [observedTs EXCEPT ![w] = 0]
    /\ UNCHANGED <<version, leaseHolder, leaseStart, leaseExpiresAt, clock, everUpgraded>>

(*
 * Isolate eviction / crash:
 * A worker may crash in any non-terminal state (including while holding the
 * lease in "upgrading" or "releasing"), leaving the SQLite lease row stale
 * until `clock >= leaseExpiresAt`.
 * Fault-tolerance assumption: at least one worker remains uncrashed.
 *)
IsolateCrash(w) ==
    /\ state[w] \in {"idle", "waiting", "reclaiming", "inserting", "upgrading", "releasing"}
    /\ Cardinality(LiveWorkers) > 1
    /\ state' = [state EXCEPT ![w] = "crashed"]
    /\ observedTs' = [observedTs EXCEPT ![w] = 0]
    /\ UNCHANGED <<version, leaseHolder, leaseStart, leaseExpiresAt, clock, everUpgraded>>

(*
 * Discrete logical clock progression:
 * Advances while a lease row exists and has not yet expired.
 * Under the lease-validity assumption (`upgrade_duration < STALE_LOCK_TTL_MS`),
 * the clock does not reach `leaseExpiresAt` while a live isolate is actively
 * upgrading; once the holder crashes, time advances to `leaseExpiresAt` so
 * live isolates can CAS-delete and reclaim the expired lease.
 *)
Tick ==
    /\ version = "v6"
    /\ leaseHolder # NONE
    /\ clock < leaseExpiresAt
    /\ clock < MAX_TIME
    /\ (ActiveUpgraders # {} => clock + 1 < leaseExpiresAt)
    /\ clock' = clock + 1
    /\ UNCHANGED <<state, version, leaseHolder, leaseStart, leaseExpiresAt, observedTs, everUpgraded>>

Next ==
    \/ \E w \in Workers : AcquireExpiringLock(w)
    \/ \E w \in Workers : ObserveStaleLease(w)
    \/ \E w \in Workers : DeleteStaleLockCAS(w)
    \/ \E w \in Workers : InsertOrIgnoreLock(w)
    \/ \E w \in Workers : WaitForSeedCompletion(w)
    \/ \E w \in Workers : CompleteUpgrade(w)
    \/ \E w \in Workers : ReleaseLock(w)
    \/ \E w \in Workers : ObserveUpgraded(w)
    \/ \E w \in Workers : IsolateCrash(w)
    \/ Tick

Fairness ==
    /\ WF_vars(Tick)
    /\ \A w \in Workers :
        /\ WF_vars(AcquireExpiringLock(w))
        /\ WF_vars(ObserveStaleLease(w))
        /\ WF_vars(DeleteStaleLockCAS(w))
        /\ WF_vars(InsertOrIgnoreLock(w))
        /\ WF_vars(CompleteUpgrade(w))
        /\ WF_vars(ReleaseLock(w))
        /\ WF_vars(ObserveUpgraded(w))

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------
(* Temporal Safety & Liveness Properties *)

(* Step-level version monotonicity: once "v7", never reverts to "v6". *)
VersionNeverReverts ==
    [][version = "v7" => version' = "v7"]_vars

(* Liveness: under weak fairness and >= 1 live worker, upgrade reaches "v7". *)
EventualUpgrade ==
    <> (version = "v7")

(* No permanent deadlock: upgrade commits "v7" and every live worker finishes. *)
NoPermanentDeadlock ==
    <> (version = "v7" /\ \A w \in Workers : state[w] \in {"done", "crashed"})

=============================================================================

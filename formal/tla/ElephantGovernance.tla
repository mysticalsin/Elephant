------------------------- MODULE ElephantGovernance -------------------------
(*
 * Formal TLA+ specification of Elephant's multi-tenant security, privacy,
 * quota, and backup-recovery state machine:
 *   - GDPR erasure & anti-resurrection tombstones
 *     (apps/api/src/gtm-embedded/router.ts `POST /crm/contacts/:id/gdpr-erase`
 *      and governance.ts `recordErasureTombstone`, `filterRestoredRecordsByTombstones`,
 *      `POST /ops/backup/restore`)
 *   - Per-user AI call & spend quotas
 *     (governance.ts `enforceAiQuota`, `recordAiSpend`)
 *   - Owner-scoped per-user LinkedIn bridge token pairing & revocation
 *     (linkedin-bridge.ts `POST /linkedin/bridge/pair`, `POST /linkedin/bridge/revoke`)
 *)
EXTENDS Naturals, FiniteSets

CONSTANTS
    Users,      \* Multi-tenant staff accounts: {"tony", "vincent"}
    Contacts,   \* CRM contact identities: {"alice", "bob"}
    MAX_CALLS,  \* Daily per-user AI call limit (e.g. 2)
    MAX_SPEND,  \* Daily per-user AI spend cap in abstract cost units (e.g. 3)
    CallCosts,  \* Allowed per-call costs (e.g. {1, 2})
    NONE        \* Sentinel value for no recent revocation actor

VARIABLES
    activeContacts,       \* Currently live contacts \in SUBSET Contacts
    tombstones,           \* Permanent GDPR erasure tombstones \in SUBSET Contacts
    backups,              \* Saved backup snapshots \in SUBSET (SUBSET Contacts)
    calls,                \* Per-user AI calls today \in [Users -> 0..MAX_CALLS]
    spend,                \* Per-user AI spend today \in [Users -> 0..MAX_SPEND]
    tokenActive,          \* Per-user LinkedIn bridge token active flag \in [Users -> BOOLEAN]
    lastRevokeActor,      \* Actor of immediately preceding RevokeOwnToken step (or NONE)
    tokenBeforeRevoke     \* Snapshot of tokenActive immediately prior to RevokeOwnToken

vars == <<
    activeContacts,
    tombstones,
    backups,
    calls,
    spend,
    tokenActive,
    lastRevokeActor,
    tokenBeforeRevoke
>>

ZeroTokens == [u \in Users |-> FALSE]

-----------------------------------------------------------------------------
(* Type invariant *)
TypeOK ==
    /\ activeContacts \in SUBSET Contacts
    /\ tombstones \in SUBSET Contacts
    /\ backups \in SUBSET (SUBSET Contacts)
    /\ calls \in [Users -> 0..MAX_CALLS]
    /\ spend \in [Users -> 0..MAX_SPEND]
    /\ tokenActive \in [Users -> BOOLEAN]
    /\ lastRevokeActor \in Users \cup {NONE}
    /\ tokenBeforeRevoke \in [Users -> BOOLEAN]

(*
 * Safety Invariant 1 - Anti-Resurrection (No PII Resurrection):
 * Across ALL reachable states -- including taking a backup before erasure,
 * executing GDPR erasure, and restoring that older pre-erasure backup --
 * no tombstoned contact can ever be present in activeContacts.
 *)
NoPiiResurrection ==
    activeContacts \cap tombstones = {}

(*
 * Safety Invariant 2 - Per-User Quota & Spend Cap Enforcement:
 * No user can ever exceed MAX_CALLS or MAX_SPEND.
 *)
QuotaNeverExceeded ==
    \A u \in Users :
        /\ calls[u] <= MAX_CALLS
        /\ spend[u] <= MAX_SPEND

(*
 * Safety Invariant 3 - Two-Account Token Isolation:
 * Immediately after any owner-scoped token revocation by user u1, u1's token
 * is inactive and EVERY other user u2's token status is identical to its
 * pre-revocation status (revoking u1 NEVER disables u2's active token).
 *)
TwoAccountTokenIsolation ==
    lastRevokeActor # NONE =>
        /\ tokenActive[lastRevokeActor] = FALSE
        /\ \A u2 \in Users \ {lastRevokeActor} :
            tokenActive[u2] = tokenBeforeRevoke[u2]

-----------------------------------------------------------------------------
Init ==
    /\ activeContacts = Contacts
    /\ tombstones = {}
    /\ backups = {}
    /\ calls = [u \in Users |-> 0]
    /\ spend = [u \in Users |-> 0]
    /\ tokenActive = [u \in Users |-> FALSE]
    /\ lastRevokeActor = NONE
    /\ tokenBeforeRevoke = ZeroTokens

(* Clear single-step revocation audit marker on non-revoke transitions. *)
ClearRevokeAudit ==
    /\ lastRevokeActor' = NONE
    /\ tokenBeforeRevoke' = ZeroTokens

(* Create or re-import a contact, blocked if already GDPR-tombstoned. *)
AddContact(c) ==
    /\ c \in Contacts
    /\ c \notin activeContacts
    /\ c \notin tombstones
    /\ activeContacts' = activeContacts \cup {c}
    /\ UNCHANGED <<tombstones, backups, calls, spend, tokenActive>>
    /\ ClearRevokeAudit

(* Non-GDPR soft delete of a contact (recoverable from backup). *)
DeleteContact(c) ==
    /\ c \in activeContacts
    /\ activeContacts' = activeContacts \ {c}
    /\ UNCHANGED <<tombstones, backups, calls, spend, tokenActive>>
    /\ ClearRevokeAudit

(*
 * Capture a workspace backup snapshot of current activeContacts
 * (`GET /ops/backup`).
 *)
TakeBackup ==
    /\ activeContacts \notin backups
    /\ backups' = backups \cup {activeContacts}
    /\ UNCHANGED <<activeContacts, tombstones, calls, spend, tokenActive>>
    /\ ClearRevokeAudit

(*
 * GDPR Right-to-Erasure (`POST /crm/contacts/:id/gdpr-erase`):
 * Scrubs the contact from activeContacts AND permanently appends its hash
 * to `_erasure_tombstones_v1`.
 *)
GdprErase(c) ==
    /\ c \in Contacts
    /\ (c \in activeContacts \/ c \notin tombstones)
    /\ activeContacts' = activeContacts \ {c}
    /\ tombstones' = tombstones \cup {c}
    /\ UNCHANGED <<backups, calls, spend, tokenActive>>
    /\ ClearRevokeAudit

(*
 * Anti-resurrection backup restore (`POST /ops/backup/restore`):
 * Reads live tombstones BEFORE replacing tenant records, filters snapshot
 * records by subtracting all tombstones (`snap \ tombstones`), and preserves
 * the permanent tombstone set.
 *)
RestoreBackup(snap) ==
    /\ snap \in backups
    /\ activeContacts' = snap \ tombstones
    /\ UNCHANGED <<tombstones, backups, calls, spend, tokenActive>>
    /\ ClearRevokeAudit

(*
 * AI generation request guarded by `enforceAiQuota` + `recordAiSpend`:
 * Admits the call strictly when `calls[u] + 1 <= MAX_CALLS` and
 * `spend[u] + cost <= MAX_SPEND`, updating only user u's quota bucket.
 *)
AiCall(u, cost) ==
    /\ u \in Users
    /\ cost \in CallCosts
    /\ calls[u] + 1 <= MAX_CALLS
    /\ spend[u] + cost <= MAX_SPEND
    /\ calls' = [calls EXCEPT ![u] = @ + 1]
    /\ spend' = [spend EXCEPT ![u] = @ + cost]
    /\ UNCHANGED <<activeContacts, tombstones, backups, tokenActive>>
    /\ ClearRevokeAudit

(*
 * UTC midnight daily quota rollover (`normalizeQuotaRecord` sameDay reset).
 *)
DailyQuotaReset(u) ==
    /\ u \in Users
    /\ (calls[u] > 0 \/ spend[u] > 0)
    /\ calls' = [calls EXCEPT ![u] = 0]
    /\ spend' = [spend EXCEPT ![u] = 0]
    /\ UNCHANGED <<activeContacts, tombstones, backups, tokenActive>>
    /\ ClearRevokeAudit

(*
 * Owner-scoped LinkedIn bridge token pairing (`POST /linkedin/bridge/pair`):
 * Mints an active bridge token solely for user u.
 *)
PairLinkedinToken(u) ==
    /\ u \in Users
    /\ tokenActive[u] = FALSE
    /\ tokenActive' = [tokenActive EXCEPT ![u] = TRUE]
    /\ UNCHANGED <<activeContacts, tombstones, backups, calls, spend>>
    /\ ClearRevokeAudit

(*
 * Owner-scoped LinkedIn bridge token revocation (`POST /linkedin/bridge/revoke`
 * with `revokeAllUsers = false`, enforcing `if (!revokeAllUsers && !isOwnToken) continue`):
 * Revokes ONLY user u's token while preserving every peer user's token state,
 * and records the atomic pre-state for invariant verification.
 *)
RevokeOwnLinkedinToken(u) ==
    /\ u \in Users
    /\ tokenActive[u] = TRUE
    /\ tokenActive' = [tokenActive EXCEPT ![u] = FALSE]
    /\ lastRevokeActor' = u
    /\ tokenBeforeRevoke' = tokenActive
    /\ UNCHANGED <<activeContacts, tombstones, backups, calls, spend>>

Next ==
    \/ \E c \in Contacts : AddContact(c)
    \/ \E c \in Contacts : DeleteContact(c)
    \/ TakeBackup
    \/ \E c \in Contacts : GdprErase(c)
    \/ \E snap \in backups : RestoreBackup(snap)
    \/ \E u \in Users, cost \in CallCosts : AiCall(u, cost)
    \/ \E u \in Users : DailyQuotaReset(u)
    \/ \E u \in Users : PairLinkedinToken(u)
    \/ \E u \in Users : RevokeOwnLinkedinToken(u)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Temporal Action Properties *)

(* Tombstones are strictly monotonic: once erased, never removed. *)
TombstonesMonotonic ==
    [][tombstones \subseteq tombstones']_vars

(* Step-level token isolation: revoking u1's token never flips u2's token. *)
TokenIsolationStep ==
    [][\A u1 \in Users :
        (tokenActive[u1] = TRUE /\ tokenActive'[u1] = FALSE) =>
            \A u2 \in Users \ {u1} : tokenActive'[u2] = tokenActive[u2]]_vars

=============================================================================

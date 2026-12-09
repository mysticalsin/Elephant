; =============================================================================
; Elephant Formal SMT-LIB2 Invariant Proofs (Z3)
; =============================================================================
; Verifies 7 foundational mathematical invariants of Elephant's core engines
; across ALL infinite integers, reals, and arbitrary sets using refutation:
; each theorem asserts the negation of its safety property inside an isolated
; (push)/(pop) scope and proves `unsat` (zero counterexamples exist).
;
; Run directly:
;   z3 -smt2 formal/smt/elephant_invariants.smt2
; =============================================================================

(set-option :produce-models false)

; -----------------------------------------------------------------------------
; THEOREM 1: Half-Open Buffered Interval Non-Overlap Soundness
; Models: apps/api/src/gtm-embedded/scheduling-engine.ts (`IntervalTree`)
;
; For all integers s1 < e1, s2 < e2, bufB >= 0, bufA >= 0:
; If IntervalTree reports no overlap between buffered [s1 - bufB, e1 + bufA)
; and [s2, e2) (i.e. e1 + bufA <= s2 \/ e2 <= s1 - bufB), then NO timestamp t
; can simultaneously satisfy both s1 - bufB <= t < e1 + bufA and s2 <= t < e2.
; -----------------------------------------------------------------------------
(push)
(echo "THEOREM_1_HALF_OPEN_BUFFER_NO_OVERLAP")
(declare-const s1 Int)
(declare-const e1 Int)
(declare-const s2 Int)
(declare-const e2 Int)
(declare-const bufB Int)
(declare-const bufA Int)
(declare-const t Int)

(assert (< s1 e1))
(assert (< s2 e2))
(assert (>= bufB 0))
(assert (>= bufA 0))

; IntervalTree non-overlap predicate on [s1 - bufB, e1 + bufA) vs [s2, e2)
(assert (or (<= (+ e1 bufA) s2) (<= e2 (- s1 bufB))))

; Negated goal: suppose a colliding timestamp t exists in both half-open ranges
(assert (<= (- s1 bufB) t))
(assert (< t (+ e1 bufA)))
(assert (<= s2 t))
(assert (< t e2))

(check-sat)
(pop)

; -----------------------------------------------------------------------------
; THEOREM 2: AI Daily Call Quota & Spend Cap Preservation
; Models: apps/api/src/gtm-embedded/governance.ts (`enforceAiQuota` + `recordAiSpend`)
;
; For all integers calls >= 0, limit >= 0, spend >= 0, cap >= 0, cost >= 0:
; If the pre-call guard `(calls + 1 <= limit) /\ (spend + cost <= cap)` holds,
; then the post-call state `(calls' = calls + 1, spend' = spend + cost)` NEVER
; violates `0 <= calls' <= limit /\ 0 <= spend' <= cap`.
; -----------------------------------------------------------------------------
(push)
(echo "THEOREM_2_QUOTA_AND_SPEND_CAP")
(declare-const calls Int)
(declare-const limit Int)
(declare-const spend Int)
(declare-const cap Int)
(declare-const cost Int)
(declare-const calls_next Int)
(declare-const spend_next Int)

(assert (>= calls 0))
(assert (>= limit 0))
(assert (>= spend 0))
(assert (>= cap 0))
(assert (>= cost 0))

; Pre-call guard
(assert (<= (+ calls 1) limit))
(assert (<= (+ spend cost) cap))

; Post-call transition
(assert (= calls_next (+ calls 1)))
(assert (= spend_next (+ spend cost)))

; Negated goal: post-call state violates non-negativity or cap bounds
(assert (not (and (<= 0 calls_next)
                  (<= calls_next limit)
                  (<= 0 spend_next)
                  (<= spend_next cap))))

(check-sat)
(pop)

; -----------------------------------------------------------------------------
; THEOREM 3: Rain Advisory Council 1.5x Weighted Supermajority Tie-Breaker
; Models: apps/api/src/gtm-embedded/council-engine.ts (Step 5 Weighted Tie-Breaking)
;
; For the 3-advisor triad (domain expert weight 15/10 = 1.5, two peers 10/10 = 1.0,
; total weight = 3.5, supermajority threshold = 2/3):
;   (a) Lone domain expert (1.5 / 3.5) can NEVER reach >= 2/3 alone
;       (1.5 * 3 >= 2 * 3.5 is false)
;   (b) Domain expert + 1 peer (2.5 / 3.5) ALWAYS satisfies >= 2/3
;       (2.5 * 3 >= 2 * 3.5 is true)
;   (c) Two peers without domain expert (2.0 / 3.5) can NEVER reach >= 2/3
;       (2.0 * 3 >= 2 * 3.5 is false)
;   (d) Over all 8 boolean voting coalitions (v_e, v_p1, v_p2), weighted share
;       >= 2/3 holds IF AND ONLY IF the domain expert and at least one peer agree.
; -----------------------------------------------------------------------------
(push)
(echo "THEOREM_3_COUNCIL_WEIGHTED_TIEBREAKER")
(declare-const w_expert Real)
(declare-const w_peer1 Real)
(declare-const w_peer2 Real)
(declare-const total_weight Real)

(assert (= w_expert (/ 15.0 10.0)))
(assert (= w_peer1 (/ 10.0 10.0)))
(assert (= w_peer2 (/ 10.0 10.0)))
(assert (= total_weight (+ w_expert w_peer1 w_peer2)))

; Arbitrary boolean coalition votes for universal equivalence check
(declare-const v_e Bool)
(declare-const v_p1 Bool)
(declare-const v_p2 Bool)

(define-fun coalition_weight ((e Bool) (p1 Bool) (p2 Bool)) Real
  (+ (ite e w_expert 0.0)
     (ite p1 w_peer1 0.0)
     (ite p2 w_peer2 0.0)))

(define-fun reaches_supermajority ((w Real)) Bool
  (>= (* w 3.0) (* 2.0 total_weight)))

; Negated goal: fail if ANY of (a), (b), (c), or full coalition iff (d) is violated
(assert
  (or
    ; Counterexample to (a): lone expert reaches >= 2/3
    (reaches_supermajority w_expert)
    ; Counterexample to (b): expert + 1 peer fails to reach >= 2/3
    (not (reaches_supermajority (+ w_expert w_peer1)))
    (not (reaches_supermajority (+ w_expert w_peer2)))
    ; Counterexample to (c): two peers without expert reach >= 2/3
    (reaches_supermajority (+ w_peer1 w_peer2))
    ; Counterexample to (d): coalition reaches >= 2/3 iff (v_e /\ (v_p1 \/ v_p2))
    (not (= (reaches_supermajority (coalition_weight v_e v_p1 v_p2))
            (and v_e (or v_p1 v_p2))))))

(check-sat)
(pop)

; -----------------------------------------------------------------------------
; THEOREM 4: GDPR Anti-Resurrection Set Law (Array/Set Theory)
; Models: apps/api/src/gtm-embedded/governance.ts (`filterRestoredRecordsByTombstones`)
;
; For ANY arbitrary backup set B : (Array Int Bool) and ANY tombstone set
; T : (Array Int Bool), defining Restore(B, T)[x] = B[x] /\ not T[x]:
; for ALL elements e, if (select T e) = true, then (select Restore e) = false.
; -----------------------------------------------------------------------------
(push)
(echo "THEOREM_4_ANTI_RESURRECTION_SET_LAW")
(declare-const B (Array Int Bool))
(declare-const T (Array Int Bool))
(declare-const Restore (Array Int Bool))
(declare-const e Int)

; Functional definition of tombstoned backup restore: Restore(B, T) = B \ T
(assert (forall ((x Int))
  (= (select Restore x) (and (select B x) (not (select T x))))))

; Negated goal: an element e is tombstoned yet resurrected in Restore
(assert (select T e))
(assert (select Restore e))

(check-sat)
(pop)

; -----------------------------------------------------------------------------
; THEOREM 5: A/B Test Effect-Size Squared Monotonicity (Nonlinear Real Arithmetic)
; Models: apps/api/src/gtm-embedded/council-engine.ts (`computeAbSampleSize`)
;
; For all real conversion rates 0 < p1 < 1 and relative lifts 0 < mde1 < mde2
; satisfying p1 * (1 + mde2) < 1:
; with delta1 = p1 * mde1 and delta2 = p1 * mde2, prove delta2^2 > delta1^2,
; guaranteeing strictly stronger denominator separation for larger target MDE.
; -----------------------------------------------------------------------------
(push)
(echo "THEOREM_5_AB_MONOTONICITY_NUMERATOR")
(declare-const p1 Real)
(declare-const mde1 Real)
(declare-const mde2 Real)
(declare-const delta1 Real)
(declare-const delta2 Real)

(assert (< 0.0 p1))
(assert (< p1 1.0))
(assert (< 0.0 mde1))
(assert (< mde1 mde2))
(assert (< (* p1 (+ 1.0 mde2)) 1.0))

(assert (= delta1 (* p1 mde1)))
(assert (= delta2 (* p1 mde2)))

; Negated goal: delta2^2 <= delta1^2
(assert (not (> (* delta2 delta2) (* delta1 delta1))))

(check-sat)
(pop)

; -----------------------------------------------------------------------------
; THEOREM 6: Overscroll Hyperbolic Rubber-Band Progressive Resistance Law
; Models: apps/web/src/lib/motion.ts (`rubberBandOffset`)
;
; For ALL real overscroll distances 0 < d1 < d2, dimension D > 0, and
; damping constant 0 < c <= 1, defining f(d) = (d * c * D) / (D + c * d):
;   (a) Progressive resistance: 0 < f(d1) < d1
;   (b) Bounded asymptotic ceiling: f(d2) < D
;   (c) Strict monotonicity: f(d1) < f(d2)
; -----------------------------------------------------------------------------
(push)
(echo "THEOREM_6_RUBBER_BAND_RESISTANCE_LAW")
(declare-const d1 Real)
(declare-const d2 Real)
(declare-const D Real)
(declare-const c Real)
(declare-const f1 Real)
(declare-const f2 Real)

(assert (< 0.0 d1))
(assert (< d1 d2))
(assert (< 0.0 D))
(assert (< 0.0 c))
(assert (<= c 1.0))

; Denominators D + c*d1 > 0 and D + c*d2 > 0, so cleared-denominator identities are exact
(assert (= (* f1 (+ D (* c d1))) (* (* d1 c) D)))
(assert (= (* f2 (+ D (* c d2))) (* (* d2 c) D)))

; Negated goal: counterexample to progressive resistance, asymptotic bound, or strict monotonicity
(assert
  (or
    (<= f1 0.0)
    (>= f1 d1)
    (>= f2 D)
    (<= f2 f1)))

(check-sat)
(pop)

; -----------------------------------------------------------------------------
; THEOREM 7: Plane Cycle Burndown Monotonicity & Basalt Hex Opacity Bounds
; Models: Plane cycle burndown counter & Basalt signal hex opacity scaling
;
; Part A (Integer Linear Arithmetic):
; For ALL integers total >= 0 and 0 <= c1 <= c2 <= total,
; defining r1 = total - c1 and r2 = total - c2:
;   0 <= r2 <= r1 <= total (non-negative, bounded by total, monotonically non-increasing).
;
; Part B (Real Linear Arithmetic):
; For ALL reals 0.0 <= u1 < u2 <= 1.0 representing normalized exponential
; recency u = 1 - exp(-v/8), defining Basalt hex opacity o(u) = 0.30 + 0.70 * u:
;   0.30 <= o(u1) < o(u2) <= 1.00 (strictly monotonic and bounded in [0.30, 1.00]).
; -----------------------------------------------------------------------------
(push)
(echo "THEOREM_7_PLANE_BURNDOWN_AND_HEX_BOUNDS")

; Part A: Plane burndown remaining invariants
(declare-const total Int)
(declare-const c1 Int)
(declare-const c2 Int)
(declare-const r1 Int)
(declare-const r2 Int)

(assert (>= total 0))
(assert (<= 0 c1))
(assert (<= c1 c2))
(assert (<= c2 total))

(assert (= r1 (- total c1)))
(assert (= r2 (- total c2)))

; Part B: Basalt signal matrix hex opacity bounds & strict monotonicity
(declare-const u1 Real)
(declare-const u2 Real)
(declare-const o1 Real)
(declare-const o2 Real)

(assert (<= 0.0 u1))
(assert (< u1 u2))
(assert (<= u2 1.0))

(assert (= o1 (+ 0.30 (* 0.70 u1))))
(assert (= o2 (+ 0.30 (* 0.70 u2))))

; Negated goal: counterexample to either burndown bounds/monotonicity or hex opacity bounds/monotonicity
(assert
  (or
    (< r2 0)
    (> r2 r1)
    (> r1 total)
    (< o1 0.30)
    (>= o1 o2)
    (> o2 1.00)))

(check-sat)
(pop)


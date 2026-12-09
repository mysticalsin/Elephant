// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: ported-from-aria

//! Counterfactual A/B significance testing (`two_proportion_z_test`, `n >= 100`
//! per arm, `p < 0.05`) and executive ROI aggregation strictly separating
//! verified live sends (`is_real_send_fact == true`) from dry-run simulations.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// ADR-008 non-overridable minimum real sends per arm before declaring an A/B winner.
pub const DEFAULT_MIN_SAMPLE_PER_ARM: u64 = 100;

/// Two-tailed alpha threshold (`p < 0.05`) required for statistical significance.
pub const AB_ALPHA: f64 = 0.05;

/// Micro-cents per currency minor unit (`1 cent = 1_000_000 micro-cents`).
pub const MICROCENTS_PER_MINOR_UNIT: f64 = 1_000_000.0;

/// Winner classification returned by [`two_proportion_z_test`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum AbWinner {
    InsufficientSample,
    Inconclusive,
    Control,
    Treatment,
}

/// Full statistical output for a two-proportion A/B skill or copy experiment.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct AbSignificanceResult {
    pub control_n: u64,
    pub control_successes: u64,
    pub control_rate: f64,
    pub treatment_n: u64,
    pub treatment_successes: u64,
    pub treatment_rate: f64,
    pub relative_lift_pct: Option<f64>,
    pub z_score: f64,
    pub p_value: f64,
    pub significant: bool,
    pub sufficient_sample: bool,
    pub winner: AbWinner,
}

/// Abramowitz & Stegun 7.1.26 complementary error function approximation
/// (maximum absolute error `< 1.5e-7`).
fn erfc_approx(x: f64) -> f64 {
    let z = x.abs();
    let t = 1.0 / (1.0 + 0.327_591_1 * z);
    let poly = t
        * (0.254_829_592
            + t * (-0.284_496_736
                + t * (1.421_413_741 + t * (-1.453_152_027 + t * 1.061_405_429))));
    let res = (poly * (-z * z).exp()).clamp(0.0, 1.0);
    if x >= 0.0 { res } else { 2.0 - res }
}

/// Runs a two-tailed two-proportion z-test comparing control `(n1, x1)` against
/// treatment `(n2, x2)`.
///
/// Enforces a minimum sample floor of `min_sample.max(100)` per arm (ADR-008)
/// and requires `p_value < 0.05` before declaring [`AbWinner::Treatment`] or
/// [`AbWinner::Control`].
pub fn two_proportion_z_test(
    n1: u64,
    x1: u64,
    n2: u64,
    x2: u64,
    min_sample: u64,
) -> AbSignificanceResult {
    let required_min = min_sample.max(DEFAULT_MIN_SAMPLE_PER_ARM);
    let c_x = x1.min(n1);
    let t_x = x2.min(n2);

    let p1 = if n1 > 0 { c_x as f64 / n1 as f64 } else { 0.0 };
    let p2 = if n2 > 0 { t_x as f64 / n2 as f64 } else { 0.0 };

    let relative_lift_pct = if p1 > 0.0 {
        Some(((p2 - p1) / p1) * 100.0)
    } else {
        None
    };

    let sufficient_sample = n1 >= required_min && n2 >= required_min;

    let (z_score, p_value) = if n1 == 0 || n2 == 0 {
        (0.0, 1.0)
    } else {
        let total_n = (n1 + n2) as f64;
        let p_pool = (c_x + t_x) as f64 / total_n;
        let variance = p_pool * (1.0 - p_pool) * (1.0 / n1 as f64 + 1.0 / n2 as f64);
        if variance <= 0.0 || !variance.is_finite() {
            (0.0, 1.0)
        } else {
            let z = (p2 - p1) / variance.sqrt();
            let p = erfc_approx(z.abs() / std::f64::consts::SQRT_2).clamp(0.0, 1.0);
            (z, p)
        }
    };

    let significant = sufficient_sample && p_value < AB_ALPHA;
    let winner = if !sufficient_sample {
        AbWinner::InsufficientSample
    } else if !significant {
        AbWinner::Inconclusive
    } else if p2 > p1 {
        AbWinner::Treatment
    } else {
        AbWinner::Control
    };

    AbSignificanceResult {
        control_n: n1,
        control_successes: c_x,
        control_rate: p1,
        treatment_n: n2,
        treatment_successes: t_x,
        treatment_rate: p2,
        relative_lift_pct,
        z_score,
        p_value,
        significant,
        sufficient_sample,
        winner,
    }
}

/// Individual send / outcome fact input consumed by [`compute_exec_roi`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SendFactRecord {
    /// `true` ONLY for verified live external sends; `false` for dry-run simulations.
    pub is_real_send_fact: bool,
    pub positive_reply: bool,
    pub meeting_booked: bool,
    pub stage2_sql: bool,
    /// Closed-won revenue in currency minor units (e.g., USD cents).
    pub won_revenue_minor: i64,
    /// Attributed enrichment/AI/royalty cost in micro-cents (`1_000_000` per minor unit).
    pub cost_microcents: i64,
}

/// Executive ROI summary strictly isolating real sends from simulated sends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct ExecRoiSummary {
    pub real_sends: u64,
    pub simulated_sends: u64,
    pub real_positive_replies: u64,
    pub simulated_positive_replies: u64,
    pub real_meetings_booked: u64,
    pub real_stage2_sqls: u64,
    pub real_positive_reply_rate: f64,
    pub real_meeting_rate: f64,
    pub real_sql_rate: f64,
    pub real_won_revenue_minor: i64,
    pub real_cost_microcents: i64,
    pub simulated_cost_microcents: i64,
    pub cost_per_real_sql_minor: Option<f64>,
    pub roi_multiple: Option<f64>,
}

/// Aggregates executive funnel and ROI metrics over `facts`, guaranteeing that
/// simulated sends (`is_real_send_fact == false`) NEVER pollute real conversion
/// rates, real pipeline revenue, real SQL counts, or ROI multiples.
pub fn compute_exec_roi(facts: &[SendFactRecord]) -> ExecRoiSummary {
    let mut real_sends = 0u64;
    let mut simulated_sends = 0u64;
    let mut real_positive_replies = 0u64;
    let mut simulated_positive_replies = 0u64;
    let mut real_meetings_booked = 0u64;
    let mut real_stage2_sqls = 0u64;
    let mut real_won_revenue_minor = 0i64;
    let mut real_cost_microcents = 0i64;
    let mut simulated_cost_microcents = 0i64;

    for fact in facts {
        if fact.is_real_send_fact {
            real_sends = real_sends.saturating_add(1);
            if fact.positive_reply {
                real_positive_replies = real_positive_replies.saturating_add(1);
            }
            if fact.meeting_booked {
                real_meetings_booked = real_meetings_booked.saturating_add(1);
            }
            if fact.stage2_sql {
                real_stage2_sqls = real_stage2_sqls.saturating_add(1);
            }
            real_won_revenue_minor =
                real_won_revenue_minor.saturating_add(fact.won_revenue_minor.max(0));
            real_cost_microcents =
                real_cost_microcents.saturating_add(fact.cost_microcents.max(0));
        } else {
            simulated_sends = simulated_sends.saturating_add(1);
            if fact.positive_reply {
                simulated_positive_replies = simulated_positive_replies.saturating_add(1);
            }
            simulated_cost_microcents =
                simulated_cost_microcents.saturating_add(fact.cost_microcents.max(0));
        }
    }

    let real_positive_reply_rate = if real_sends > 0 {
        real_positive_replies as f64 / real_sends as f64
    } else {
        0.0
    };
    let real_meeting_rate = if real_sends > 0 {
        real_meetings_booked as f64 / real_sends as f64
    } else {
        0.0
    };
    let real_sql_rate = if real_sends > 0 {
        real_stage2_sqls as f64 / real_sends as f64
    } else {
        0.0
    };

    let real_cost_minor = real_cost_microcents as f64 / MICROCENTS_PER_MINOR_UNIT;
    let cost_per_real_sql_minor = if real_stage2_sqls > 0 {
        Some(real_cost_minor / real_stage2_sqls as f64)
    } else {
        None
    };
    let roi_multiple = if real_cost_minor > 0.0 {
        Some(real_won_revenue_minor as f64 / real_cost_minor)
    } else {
        None
    };

    ExecRoiSummary {
        real_sends,
        simulated_sends,
        real_positive_replies,
        simulated_positive_replies,
        real_meetings_booked,
        real_stage2_sqls,
        real_positive_reply_rate,
        real_meeting_rate,
        real_sql_rate,
        real_won_revenue_minor,
        real_cost_microcents,
        simulated_cost_microcents,
        cost_per_real_sql_minor,
        roi_multiple,
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use super::*;

    #[test]
    fn z_test_enforces_min_sample_100_and_p_lt_0_05() {
        // Under-sampled arm must NEVER declare a winner even with extreme lift
        let small = two_proportion_z_test(50, 2, 50, 25, 10);
        assert!(!small.sufficient_sample);
        assert!(!small.significant);
        assert_eq!(small.winner, AbWinner::InsufficientSample);

        // Clear treatment win: 10/200 (5%) vs 30/200 (15%)
        let win = two_proportion_z_test(200, 10, 200, 30, 100);
        assert!(win.sufficient_sample);
        assert!(win.significant);
        assert!(win.p_value < 0.05);
        assert_eq!(win.winner, AbWinner::Treatment);

        // No difference: 15/150 vs 16/150
        let flat = two_proportion_z_test(150, 15, 150, 16, 100);
        assert!(flat.sufficient_sample);
        assert!(!flat.significant);
        assert_eq!(flat.winner, AbWinner::Inconclusive);
    }

    #[test]
    fn exec_roi_strictly_isolates_real_vs_simulated_sends() {
        let facts = vec![
            SendFactRecord {
                is_real_send_fact: true,
                positive_reply: true,
                meeting_booked: true,
                stage2_sql: true,
                won_revenue_minor: 500_000, // $5,000.00
                cost_microcents: 50_000_000_000, // $500.00
            },
            SendFactRecord {
                is_real_send_fact: true,
                positive_reply: false,
                meeting_booked: false,
                stage2_sql: false,
                won_revenue_minor: 0,
                cost_microcents: 0,
            },
            // Simulated dry-run fact with fake massive revenue must NOT enter real ROI!
            SendFactRecord {
                is_real_send_fact: false,
                positive_reply: true,
                meeting_booked: true,
                stage2_sql: true,
                won_revenue_minor: 99_999_999,
                cost_microcents: 10_000_000,
            },
        ];

        let roi = compute_exec_roi(&facts);
        assert_eq!(roi.real_sends, 2);
        assert_eq!(roi.simulated_sends, 1);
        assert_eq!(roi.real_positive_replies, 1);
        assert_eq!(roi.simulated_positive_replies, 1);
        assert_eq!(roi.real_stage2_sqls, 1);
        assert_eq!(roi.real_won_revenue_minor, 500_000);
        assert!((roi.real_positive_reply_rate - 0.5).abs() < 1e-9);
        assert!((roi.roi_multiple.unwrap() - 10.0).abs() < 1e-6);
    }
}

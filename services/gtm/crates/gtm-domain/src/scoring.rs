// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: ported-from-aria

//! Explainable 7-dimension Model 3 ICP fit scorer with tri-state weight
//! renormalization, plus NFKC/whitespace-normalized verbatim observation verifier.

use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;
use utoipa::ToSchema;

/// Neutral score assigned when a dimension's value is [`DimensionInput::Unknown`].
pub const UNKNOWN_DIMENSION_SCORE: f64 = 50.0;

/// Base Model 3 weights (summing strictly to `100`).
pub const WEIGHT_ROLE: u8 = 24;
pub const WEIGHT_SKILLS: u8 = 28;
pub const WEIGHT_EXPERIENCE: u8 = 16;
pub const WEIGHT_LOCATION: u8 = 10;
pub const WEIGHT_COMPANY_STAGE: u8 = 8;
pub const WEIGHT_INDUSTRY: u8 = 8;
pub const WEIGHT_ACTIVITY: u8 = 6;

/// Tri-state score input for a single ICP fit dimension.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(tag = "state", content = "score", rename_all = "snake_case")]
pub enum DimensionInput {
    /// Observed score on `0.0..=100.0`.
    Scored(f64),
    /// Signal missing/unobserved — neutral fallback (`50.0`) retaining dimension weight.
    Unknown,
    /// Dimension inapplicable to this ICP — weight is redistributed proportionally to remaining dimensions.
    NotApplicable,
}

/// Complete 7-dimension Model 3 fit scoring input.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct FitScoreInput {
    pub role: DimensionInput,
    pub skills: DimensionInput,
    pub experience: DimensionInput,
    pub location: DimensionInput,
    pub company_stage: DimensionInput,
    pub industry: DimensionInput,
    pub activity: DimensionInput,
}

/// Per-dimension explainability breakdown emitted for Glass-Box UI inspection.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct FitDimensionBreakdown {
    pub dimension: String,
    pub base_weight: u8,
    pub effective_weight: f64,
    pub input: DimensionInput,
    pub resolved_score: Option<f64>,
    pub weighted_contribution: f64,
}

/// Final explainable ICP fit score (`0..=100`) and full per-dimension breakdown.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct FitScoreResult {
    pub total: u8,
    pub breakdown: Vec<FitDimensionBreakdown>,
}

/// Computes the explainable 7-dimension Model 3 ICP fit score.
///
/// - [`DimensionInput::Scored(s)`]: clamped to `0.0..=100.0` (non-finite values treated safely as `0.0`).
/// - [`DimensionInput::Unknown`]: assigned neutral `50.0` while keeping its base weight.
/// - [`DimensionInput::NotApplicable`]: excluded, renormalizing remaining active weights to `1.0`.
pub fn compute_fit_score(input: &FitScoreInput) -> FitScoreResult {
    let dims: [(&str, u8, DimensionInput); 7] = [
        ("role", WEIGHT_ROLE, input.role),
        ("skills", WEIGHT_SKILLS, input.skills),
        ("experience", WEIGHT_EXPERIENCE, input.experience),
        ("location", WEIGHT_LOCATION, input.location),
        ("company_stage", WEIGHT_COMPANY_STAGE, input.company_stage),
        ("industry", WEIGHT_INDUSTRY, input.industry),
        ("activity", WEIGHT_ACTIVITY, input.activity),
    ];

    let active_weight_sum: f64 = dims
        .iter()
        .filter(|(_, _, state)| !matches!(state, DimensionInput::NotApplicable))
        .map(|(_, weight, _)| f64::from(*weight))
        .sum();

    let mut breakdown = Vec::with_capacity(dims.len());
    let mut total_weighted = 0.0_f64;

    for (name, base_weight, state) in dims {
        let (effective_weight, resolved_score, weighted_contribution) = match state {
            DimensionInput::NotApplicable => (0.0, None, 0.0),
            DimensionInput::Unknown => {
                let eff = if active_weight_sum > 0.0 {
                    f64::from(base_weight) / active_weight_sum
                } else {
                    0.0
                };
                let contrib = UNKNOWN_DIMENSION_SCORE * eff;
                (eff, Some(UNKNOWN_DIMENSION_SCORE), contrib)
            }
            DimensionInput::Scored(raw) => {
                let clamped = if raw.is_finite() {
                    raw.clamp(0.0, 100.0)
                } else {
                    0.0
                };
                let eff = if active_weight_sum > 0.0 {
                    f64::from(base_weight) / active_weight_sum
                } else {
                    0.0
                };
                let contrib = clamped * eff;
                (eff, Some(clamped), contrib)
            }
        };

        total_weighted += weighted_contribution;
        breakdown.push(FitDimensionBreakdown {
            dimension: name.to_owned(),
            base_weight,
            effective_weight,
            input: state,
            resolved_score,
            weighted_contribution,
        });
    }

    let total = if active_weight_sum > 0.0 && total_weighted.is_finite() {
        total_weighted.round().clamp(0.0, 100.0) as u8
    } else {
        0
    };

    FitScoreResult { total, breakdown }
}

fn normalize_verbatim(raw: &str) -> String {
    let nfkc: String = raw
        .nfkc()
        .filter(|c| {
            !matches!(
                *c,
                '\u{200B}'
                    | '\u{200C}'
                    | '\u{200D}'
                    | '\u{2060}'
                    | '\u{FEFF}'
                    | '\u{00AD}'
                    | '\u{0000}'
            )
        })
        .collect();
    nfkc.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Verifies that `quote` appears verbatim inside `fetched_text` after NFKC Unicode
/// normalization and Unicode whitespace collapsing.
///
/// Rejects empty or whitespace-only quotes unconditionally.
pub fn verify_observation_verbatim(fetched_text: &str, quote: &str) -> bool {
    let norm_quote = normalize_verbatim(quote);
    if norm_quote.is_empty() {
        return false;
    }
    let norm_source = normalize_verbatim(fetched_text);
    if norm_source.is_empty() {
        return false;
    }
    norm_source.contains(&norm_quote)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use super::*;

    #[test]
    fn weights_sum_to_100() {
        let sum = u16::from(WEIGHT_ROLE)
            + u16::from(WEIGHT_SKILLS)
            + u16::from(WEIGHT_EXPERIENCE)
            + u16::from(WEIGHT_LOCATION)
            + u16::from(WEIGHT_COMPANY_STAGE)
            + u16::from(WEIGHT_INDUSTRY)
            + u16::from(WEIGHT_ACTIVITY);
        assert_eq!(sum, 100);
    }

    #[test]
    fn tri_state_fit_score_handles_unknown_and_not_applicable_renormalization() {
        let all_unknown = FitScoreInput {
            role: DimensionInput::Unknown,
            skills: DimensionInput::Unknown,
            experience: DimensionInput::Unknown,
            location: DimensionInput::Unknown,
            company_stage: DimensionInput::Unknown,
            industry: DimensionInput::Unknown,
            activity: DimensionInput::Unknown,
        };
        let res = compute_fit_score(&all_unknown);
        assert_eq!(res.total, 50);

        let partial = FitScoreInput {
            role: DimensionInput::Scored(100.0),
            skills: DimensionInput::Scored(0.0),
            experience: DimensionInput::NotApplicable,
            location: DimensionInput::NotApplicable,
            company_stage: DimensionInput::NotApplicable,
            industry: DimensionInput::NotApplicable,
            activity: DimensionInput::NotApplicable,
        };
        let res_partial = compute_fit_score(&partial);
        // 24 / (24 + 28) * 100 = 46.1538 -> 46
        assert_eq!(res_partial.total, 46);
        let eff_sum: f64 = res_partial
            .breakdown
            .iter()
            .map(|b| b.effective_weight)
            .sum();
        assert!((eff_sum - 1.0).abs() < 1e-9);

        let all_na = FitScoreInput {
            role: DimensionInput::NotApplicable,
            skills: DimensionInput::NotApplicable,
            experience: DimensionInput::NotApplicable,
            location: DimensionInput::NotApplicable,
            company_stage: DimensionInput::NotApplicable,
            industry: DimensionInput::NotApplicable,
            activity: DimensionInput::NotApplicable,
        };
        assert_eq!(compute_fit_score(&all_na).total, 0);
    }

    #[test]
    fn verbatim_verifier_normalizes_nfkc_and_whitespace() {
        // Ligature ﬁ (U+FB01) normalizes via NFKC to "fi", NBSP & newlines collapse to single space
        let fetched = "Acme\u{00A0}Corp\n  announced   a  \u{FB01}nancing   round of $40M.";
        assert!(verify_observation_verbatim(
            fetched,
            "Acme Corp announced a financing round of $40M."
        ));
        assert!(!verify_observation_verbatim(fetched, "raised $100M"));
        assert!(!verify_observation_verbatim(fetched, "   \n\t "));
        assert!(!verify_observation_verbatim("", "anything"));
    }
}

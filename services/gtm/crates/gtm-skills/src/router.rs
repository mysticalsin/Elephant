// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Deterministic GTM skill router with Glass-Box match explanations and
//! `blake3`-backed A/B experiment arm assignment.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::seed_skills::{SkillArtifact, SkillKind};

/// Default maximum number of ranked skill matches returned by [`route_skills`].
pub const DEFAULT_ROUTE_LIMIT: usize = 5;

const CHANNEL_WEIGHT: u32 = 35;
const PERSONA_WEIGHT: u32 = 25;
const INDUSTRY_WEIGHT: u32 = 20;
const LANGUAGE_WEIGHT: u32 = 20;
const REGION_WEIGHT: u32 = 15;
const CATEGORY_WEIGHT: u32 = 10;

/// Context dimensions used to select the best GTM skills for a campaign or draft.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillRouteRequest {
    pub channel: Option<String>,
    pub persona: Option<String>,
    pub industry: Option<String>,
    pub region: Option<String>,
    pub language: Option<String>,
    #[serde(default)]
    pub categories: Vec<String>,
    pub limit: Option<usize>,
}

/// A ranked skill match paired with explicit human-readable reasons for the
/// Glass-Box decision panel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillMatch {
    pub skill_id: String,
    pub version: String,
    pub sha256: String,
    pub category: String,
    pub kind: SkillKind,
    pub score: u32,
    pub match_reasons: Vec<String>,
}

/// Experiment arm assignment for counterfactual A/B skill lift evaluation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum AbArm {
    Control,
    Treatment,
}

fn contains_ci(haystack: &[String], needle: &str) -> bool {
    haystack
        .iter()
        .any(|entry| entry.eq_ignore_ascii_case(needle) || entry == "*")
}

fn normalized_opt(opt: Option<&str>) -> Option<&str> {
    opt.map(str::trim).filter(|s| !s.is_empty())
}

/// Selects and ranks the best matching skills from `catalog` using
/// `(channel, persona, industry, region, language)` and optional `categories`,
/// producing explicit `match_reasons` for the Glass-Box explanation panel.
///
/// When `req.channel` is specified, skills that do not declare support for that
/// channel are excluded so channel-specific playbooks (for example email vs.
/// `LinkedIn`) never cross-contaminate drafts.
pub fn route_skills(catalog: &[SkillArtifact], req: &SkillRouteRequest) -> Vec<SkillMatch> {
    let channel = normalized_opt(req.channel.as_deref());
    let persona = normalized_opt(req.persona.as_deref());
    let industry = normalized_opt(req.industry.as_deref());
    let region = normalized_opt(req.region.as_deref());
    let language = normalized_opt(req.language.as_deref());
    let limit = req.limit.unwrap_or(DEFAULT_ROUTE_LIMIT);

    if limit == 0 {
        return Vec::new();
    }

    let has_any_filter = channel.is_some()
        || persona.is_some()
        || industry.is_some()
        || region.is_some()
        || language.is_some()
        || !req.categories.is_empty();

    let mut matches: Vec<SkillMatch> = Vec::new();

    for artifact in catalog {
        // Hard category filter if categories were explicitly requested
        if !req.categories.is_empty() && !contains_ci(&req.categories, &artifact.category) {
            continue;
        }

        // Hard channel compatibility filter when a specific channel is requested
        if let Some(ch) = channel
            && !contains_ci(&artifact.channels, ch)
        {
            continue;
        }

        let mut score: u32 = 0;
        let mut match_reasons: Vec<String> = Vec::new();

        if let Some(ch) = channel {
            score += CHANNEL_WEIGHT;
            match_reasons.push(format!("channel matched: {ch}"));
        }

        if let Some(p) = persona
            && contains_ci(&artifact.personas, p)
        {
            score += PERSONA_WEIGHT;
            match_reasons.push(format!("persona matched: {p}"));
        }

        if let Some(ind) = industry
            && contains_ci(&artifact.industries, ind)
        {
            score += INDUSTRY_WEIGHT;
            match_reasons.push(format!("industry matched: {ind}"));
        }

        if let Some(reg) = region
            && contains_ci(&artifact.regions, reg)
        {
            score += REGION_WEIGHT;
            match_reasons.push(format!("region matched: {reg}"));
        }

        if let Some(lang) = language
            && contains_ci(&artifact.languages, lang)
        {
            score += LANGUAGE_WEIGHT;
            match_reasons.push(format!("language matched: {lang}"));
        }

        if !req.categories.is_empty() {
            score += CATEGORY_WEIGHT;
            match_reasons.push(format!("category matched: {}", artifact.category));
        }

        if !has_any_filter {
            score = 1;
            match_reasons.push("default catalog match".to_string());
        }

        if score > 0 {
            matches.push(SkillMatch {
                skill_id: artifact.skill_id.clone(),
                version: artifact.version.clone(),
                sha256: artifact.sha256.clone(),
                category: artifact.category.clone(),
                kind: artifact.kind,
                score,
                match_reasons,
            });
        }
    }

    matches.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| a.skill_id.cmp(&b.skill_id))
            .then_with(|| a.version.cmp(&b.version))
    });
    matches.truncate(limit);
    matches
}

/// Deterministically assigns a contact to [`AbArm::Control`] or
/// [`AbArm::Treatment`] using domain-separated, length-prefixed `blake3`
/// hashing over `(tenant_id, experiment_id, contact_id)`.
pub fn assign_ab_arm(tenant_id: &str, experiment_id: &str, contact_id: &str) -> AbArm {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"elephant.gtm.ab_arm.v1\0");
    for part in [tenant_id, experiment_id, contact_id] {
        hasher.update(&(part.len() as u64).to_le_bytes());
        hasher.update(part.as_bytes());
    }
    let digest = hasher.finalize();
    if digest.as_bytes()[0] & 1 == 0 {
        AbArm::Control
    } else {
        AbArm::Treatment
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::seed_skills::build_seed_rain_catalog;
    use ed25519_dalek::SigningKey;

    fn test_catalog() -> Vec<SkillArtifact> {
        let sk = SigningKey::from_bytes(&[0x33; 32]);
        build_seed_rain_catalog(&sk)
    }

    #[test]
    fn route_skills_selects_eu_compliance_skill_with_full_glass_box_reasons() {
        let catalog = test_catalog();
        let req = SkillRouteRequest {
            channel: Some("email".to_string()),
            persona: Some("ciso".to_string()),
            industry: Some("fintech".to_string()),
            region: Some("EU".to_string()),
            language: Some("fr".to_string()),
            categories: Vec::new(),
            limit: Some(3),
        };

        let results = route_skills(&catalog, &req);
        assert_ne!(results.len(), 0);
        assert_eq!(
            results[0].skill_id,
            "rain.elephant.eu-enterprise-compliance-gtm"
        );
        assert_eq!(results[0].score, 115);
        assert_eq!(
            results[0].match_reasons,
            vec![
                "channel matched: email",
                "persona matched: ciso",
                "industry matched: fintech",
                "region matched: EU",
                "language matched: fr",
            ]
        );
    }

    #[test]
    fn route_skills_enforces_channel_isolation() {
        let catalog = test_catalog();
        let linkedin_req = SkillRouteRequest {
            channel: Some("linkedin".to_string()),
            persona: Some("founder".to_string()),
            industry: Some("saas".to_string()),
            region: Some("EU".to_string()),
            language: Some("fr".to_string()),
            categories: Vec::new(),
            limit: Some(10),
        };

        let results = route_skills(&catalog, &linkedin_req);
        assert_ne!(results.len(), 0);
        assert_eq!(
            results[0].skill_id,
            "rain.elephant.linkedin-human-etiquette"
        );
        // Email-only framework must never appear in LinkedIn route results
        assert!(
            !results
                .iter()
                .any(|m| m.skill_id == "rain.elephant.concise-email-framework")
        );
    }

    #[test]
    fn route_skills_supports_category_filter_and_limit() {
        let catalog = test_catalog();
        let req = SkillRouteRequest {
            channel: Some("email".to_string()),
            persona: Some("ciso".to_string()),
            industry: Some("cybersecurity".to_string()),
            region: Some("US".to_string()),
            language: Some("en".to_string()),
            categories: vec!["email_framework".to_string()],
            limit: Some(5),
        };

        let results = route_skills(&catalog, &req);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].skill_id, "rain.elephant.concise-email-framework");
        assert!(
            results[0]
                .match_reasons
                .iter()
                .any(|r| r == "category matched: email_framework")
        );
    }

    #[test]
    fn assign_ab_arm_is_deterministic_and_balanced() {
        let first = assign_ab_arm("ten_01", "exp_01", "cnt_12345");
        let second = assign_ab_arm("ten_01", "exp_01", "cnt_12345");
        assert_eq!(first, second);

        let mut control_count = 0usize;
        let mut treatment_count = 0usize;
        for i in 0..1_000 {
            let contact_id = format!("cnt_{i:04}");
            match assign_ab_arm("ten_alpha", "exp_q4", &contact_id) {
                AbArm::Control => control_count += 1,
                AbArm::Treatment => treatment_count += 1,
            }
        }
        assert_eq!(control_count + treatment_count, 1_000);
        // Expect reasonable ~50/50 split within [420, 580] for 1,000 samples
        assert!(
            (420..=580).contains(&control_count),
            "unexpected A/B split: control={control_count}, treatment={treatment_count}"
        );
    }
}

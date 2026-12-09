// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Original clean-room Elephant GTM seed skill artifacts, canonical signing
//! serialization, and deterministic SHA-256 + Ed25519 signing helpers.

use base64::{Engine as _, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signer, SigningKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::ToSchema;

/// Default signing key identifier matching the Rain MCP contract.
pub const DEFAULT_SIGNING_KEY_ID: &str = "rain-root-2026-q4";

/// Canonical domain separator prefixed to every Ed25519 skill signature payload.
const SIGNING_DOMAIN_SEPARATOR: &[u8] = b"elephant.rain.skill.artifact.v1\0";

/// Real minimal valid WebAssembly 1.0 module exporting `score(i32) -> i32`.
///
/// Semantics:
/// - `score(x)` where `x <= 0` returns `0`
/// - `score(x)` where `x >= 85` returns `100`
/// - otherwise returns `x + 15` (strictly bounded within `0..=100`, overflow-free)
///
/// Zero imports, zero linear memory, zero ambient capabilities.
pub const SEED_SIGNAL_SCORER_WASM: &[u8] = &[
    // Magic "\0asm" + Version 1
    0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00,
    // Type section (id=1, len=6): 1 func type (i32) -> (i32)
    0x01, 0x06, 0x01, 0x60, 0x01, 0x7F, 0x01, 0x7F,
    // Function section (id=3, len=2): 1 function using type index 0
    0x03, 0x02, 0x01, 0x00,
    // Export section (id=7, len=9): export "score" as func 0
    0x07, 0x09, 0x01, 0x05, b's', b'c', b'o', b'r', b'e', 0x00, 0x00,
    // Code section (id=10, len=33): 1 body of 31 bytes
    0x0A, 0x21, 0x01, 0x1F,
    0x00,             // 0 local declarations
    0x20, 0x00,       // local.get 0
    0x41, 0x00,       // i32.const 0
    0x4C,             // i32.le_s
    0x04, 0x40,       // if (empty blocktype)
    0x41, 0x00,       //   i32.const 0
    0x0F,             //   return
    0x0B,             // end
    0x20, 0x00,       // local.get 0
    0x41, 0xD5, 0x00, // i32.const 85 (signed LEB128)
    0x4E,             // i32.ge_s
    0x04, 0x40,       // if (empty blocktype)
    0x41, 0xE4, 0x00, //   i32.const 100 (signed LEB128)
    0x0F,             //   return
    0x0B,             // end
    0x20, 0x00,       // local.get 0
    0x41, 0x0F,       // i32.const 15 (signed LEB128)
    0x6A,             // i32.add
    0x0B,             // end function
];

/// Execution kind of a Rain skill artifact.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SkillKind {
    /// Declarative operator playbook delivered as linted Markdown.
    DeclarativeMarkdown,
    /// Pure deterministic WebAssembly module executed inside `wasmtime`.
    WasmExecutable,
}

/// Content-addressed, Ed25519-signed Rain GTM skill artifact matching
/// `docs/gtm/RAIN-MCP-CONTRACT.md` Section 2.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillArtifact {
    pub skill_id: String,
    pub version: String,
    pub sha256: String,
    pub ed25519_signature: String,
    pub signing_key_id: String,
    pub kind: SkillKind,
    pub category: String,
    pub author_name: String,
    pub royalty_bps: u32,
    pub channels: Vec<String>,
    pub personas: Vec<String>,
    pub industries: Vec<String>,
    pub regions: Vec<String>,
    pub languages: Vec<String>,
    pub allowed_tools: Vec<String>,
    pub max_wasm_fuel: u64,
    pub max_wasm_memory_bytes: usize,
    pub markdown_body: String,
    pub wasm_module_base64: Option<String>,
}

/// Computes lowercase hex SHA-256 over arbitrary payload bytes.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    hex::encode(digest)
}

fn push_len_prefixed(buf: &mut Vec<u8>, bytes: &[u8]) {
    let len = bytes.len() as u64;
    buf.extend_from_slice(&len.to_le_bytes());
    buf.extend_from_slice(bytes);
}

fn push_string_list(buf: &mut Vec<u8>, items: &[String]) {
    let count = items.len() as u64;
    buf.extend_from_slice(&count.to_le_bytes());
    for item in items {
        push_len_prefixed(buf, item.as_bytes());
    }
}

/// Produces unambiguous, length-prefixed canonical bytes covering every field of
/// a [`SkillArtifact`] except `ed25519_signature`.
pub fn canonical_signing_bytes(artifact: &SkillArtifact) -> Vec<u8> {
    let mut buf = Vec::with_capacity(512 + artifact.markdown_body.len());
    buf.extend_from_slice(SIGNING_DOMAIN_SEPARATOR);
    push_len_prefixed(&mut buf, artifact.skill_id.as_bytes());
    push_len_prefixed(&mut buf, artifact.version.as_bytes());
    push_len_prefixed(&mut buf, artifact.sha256.as_bytes());
    push_len_prefixed(&mut buf, artifact.signing_key_id.as_bytes());
    let kind_byte: u8 = match artifact.kind {
        SkillKind::DeclarativeMarkdown => 0,
        SkillKind::WasmExecutable => 1,
    };
    buf.push(kind_byte);
    push_len_prefixed(&mut buf, artifact.category.as_bytes());
    push_len_prefixed(&mut buf, artifact.author_name.as_bytes());
    buf.extend_from_slice(&artifact.royalty_bps.to_le_bytes());
    push_string_list(&mut buf, &artifact.channels);
    push_string_list(&mut buf, &artifact.personas);
    push_string_list(&mut buf, &artifact.industries);
    push_string_list(&mut buf, &artifact.regions);
    push_string_list(&mut buf, &artifact.languages);
    push_string_list(&mut buf, &artifact.allowed_tools);
    buf.extend_from_slice(&artifact.max_wasm_fuel.to_le_bytes());
    buf.extend_from_slice(&(artifact.max_wasm_memory_bytes as u64).to_le_bytes());
    push_len_prefixed(&mut buf, artifact.markdown_body.as_bytes());
    match &artifact.wasm_module_base64 {
        None => buf.push(0),
        Some(wasm_b64) => {
            buf.push(1);
            push_len_prefixed(&mut buf, wasm_b64.as_bytes());
        }
    }
    buf
}

/// Computes the content-addressed SHA-256 digest and Ed25519 signature over a
/// [`SkillArtifact`] in place and returns the signed artifact.
///
/// For `DeclarativeMarkdown`, `sha256` hashes `markdown_body` bytes and clears
/// `wasm_module_base64`. For `WasmExecutable`, `sha256` hashes `raw_wasm` if
/// supplied (encoding it into `wasm_module_base64`) or hashes the decoded
/// existing `wasm_module_base64` bytes when valid.
pub fn sign_skill_artifact(
    mut artifact: SkillArtifact,
    raw_wasm: Option<&[u8]>,
    signing_key: &SigningKey,
) -> SkillArtifact {
    match artifact.kind {
        SkillKind::DeclarativeMarkdown => {
            artifact.wasm_module_base64 = None;
            artifact.sha256 = sha256_hex(artifact.markdown_body.as_bytes());
        }
        SkillKind::WasmExecutable => {
            if let Some(wasm_bytes) = raw_wasm {
                artifact.sha256 = sha256_hex(wasm_bytes);
                artifact.wasm_module_base64 = Some(STANDARD.encode(wasm_bytes));
            } else if let Some(existing_b64) = &artifact.wasm_module_base64
                && let Ok(decoded) = STANDARD.decode(existing_b64)
            {
                artifact.sha256 = sha256_hex(&decoded);
            }
        }
    }

    let message = canonical_signing_bytes(&artifact);
    let signature = signing_key.sign(&message);
    artifact.ed25519_signature = STANDARD.encode(signature.to_bytes());
    artifact
}

fn str_vec(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| (*s).to_string()).collect()
}

struct DeclarativeSeedSpec<'a> {
    skill_id: &'a str,
    category: &'a str,
    author_name: &'a str,
    royalty_bps: u32,
    channels: &'a [&'a str],
    personas: &'a [&'a str],
    industries: &'a [&'a str],
    regions: &'a [&'a str],
    languages: &'a [&'a str],
    markdown_body: &'a str,
}

fn build_declarative_seed(
    spec: &DeclarativeSeedSpec<'_>,
    signing_key: &SigningKey,
) -> SkillArtifact {
    let unsigned = SkillArtifact {
        skill_id: spec.skill_id.to_string(),
        version: "1.0.0".to_string(),
        sha256: String::new(),
        ed25519_signature: String::new(),
        signing_key_id: DEFAULT_SIGNING_KEY_ID.to_string(),
        kind: SkillKind::DeclarativeMarkdown,
        category: spec.category.to_string(),
        author_name: spec.author_name.to_string(),
        royalty_bps: spec.royalty_bps,
        channels: str_vec(spec.channels),
        personas: str_vec(spec.personas),
        industries: str_vec(spec.industries),
        regions: str_vec(spec.regions),
        languages: str_vec(spec.languages),
        allowed_tools: Vec::new(),
        max_wasm_fuel: 0,
        max_wasm_memory_bytes: 0,
        markdown_body: spec.markdown_body.trim().to_string(),
        wasm_module_base64: None,
    };
    sign_skill_artifact(unsigned, None, signing_key)
}

/// Builds Elephant's 10 original clean-room GTM seed skill packs covering every
/// core outbound and revenue discipline, signed with Ed25519 + SHA-256.
pub fn build_seed_rain_catalog(signing_key: &SigningKey) -> Vec<SkillArtifact> {
    let declarative_specs = [
        DeclarativeSeedSpec {
            skill_id: "rain.elephant.icp-offer-positioning",
            category: "icp_offer",
            author_name: "Elephant GTM Strategy Guild",
            royalty_bps: 600,
            channels: &["email", "linkedin", "strategy"],
            personas: &["vp_sales", "cro", "founder", "head_of_growth"],
            industries: &["saas", "b2b_software", "fintech", "cybersecurity"],
            regions: &["US", "UK", "EU", "CA"],
            languages: &["en"],
            markdown_body: r"
# ICP & Offer Positioning Blueprint

## Purpose
Sharpen target-segment selection and offer framing around measurable operational bottlenecks rather than generic feature lists.

## Positioning Discipline
1. **Anchor on a costly operational failure mode**: State the exact workflow stall, latency cost, or compliance risk the buyer already owns in their quarterly metrics.
2. **Define clear exclusion criteria**: Name which company sizes, maturity stages, or operating models are out of scope so outbound volume stays focused on high-fit accounts.
3. **Quantify proof without hype**: Pair every capability claim with a concrete before-and-after operational range observed in comparable teams.
4. **Separate trigger from baseline fit**: Firmographics establish eligibility; an active operational change establishes urgency.

## Deliverable Checklist
- One-sentence segment definition naming industry, team shape, and system constraint.
- Three concrete buyer problems phrased in the buyer's operational vocabulary.
- One verifiable proof point per buyer problem.
- Clear low-friction next step matched to buyer readiness (benchmark review, brief diagnostic, or peer comparison).
",
        },
        DeclarativeSeedSpec {
            skill_id: "rain.elephant.prospecting-hypothesis",
            category: "prospecting",
            author_name: "Elephant Pipeline Research Lab",
            royalty_bps: 650,
            channels: &["email", "linkedin"],
            personas: &["sdr", "ae", "head_of_sales", "vp_revenue"],
            industries: &["saas", "devtools", "cloud_infra", "fintech"],
            regions: &["US", "UK", "EU"],
            languages: &["en"],
            markdown_body: r"
# Hypothesis-First Prospecting Standard

## Purpose
Replace high-volume list spraying with concise, falsifiable account hypotheses formed before the first touch.

## Workflow
1. **Select the unit of relevance**: Identify the specific business unit, product line, or regional team experiencing friction rather than addressing the parent holding company generically.
2. **Write a single falsifiable hypothesis**: Complete the template: 'Because [observable company event], [role] is likely dealing with [specific bottleneck] over the next two quarters.'
3. **Map the buyer committee**: Pair one economic sponsor (budget and risk owner) with one operational champion (workflow owner) before sequencing touches.
4. **Respect contact density limits**: Avoid flooding more than two stakeholders in the same department simultaneously; coordinate messaging across roles so threads stay coherent.

## Quality Gate
- Every account entering a campaign carries a dated evidence note and a confidence tier.
- Discard contacts whose role title does not plausibly own the hypothesized problem.
",
        },
        DeclarativeSeedSpec {
            skill_id: "rain.elephant.signal-triggered-angles",
            category: "signal_playbook",
            author_name: "Elephant Signal Intelligence Team",
            royalty_bps: 750,
            channels: &["email", "linkedin"],
            personas: &["ciso", "vp_engineering", "cto", "vp_sales"],
            industries: &["cybersecurity", "saas", "fintech", "enterprise_it"],
            regions: &["US", "UK", "EU"],
            languages: &["en"],
            markdown_body: r"
# Signal-Triggered Outreach Angles

## Purpose
Convert verified public business events into timely, respectful opening lines that demonstrate genuine situational awareness.

## Supported Event Classes
- **Executive leadership change**: New functional leaders audit inherited bottlenecks during their first ninety days; frame value around fast visibility and risk reduction.
- **Compliance or audit milestone**: Announcements of SOC 2, ISO 27001, DORA, or regulated-market expansion create acute review workloads.
- **Targeted hiring clusters**: Multiple open requisitions in one narrow team signal capacity strain and tooling gaps.
- **Platform or geography expansion**: Entering a new region introduces localized operational complexity.

## Drafting Rules
1. Cite only verified, publicly observable facts; never fabricate familiarity or claim private insider visibility.
2. Connect the signal to one plausible operational implication in a single sentence.
3. Keep the tone matter-of-fact and peer-level; avoid theatrical congratulations or exaggerated flattery.
",
        },
        DeclarativeSeedSpec {
            skill_id: "rain.elephant.account-evidence-research",
            category: "account_research",
            author_name: "Elephant Revenue Intelligence",
            royalty_bps: 700,
            channels: &["email", "linkedin", "research"],
            personas: &["ae", "enterprise_ae", "vp_sales", "cfo"],
            industries: &["enterprise_it", "fintech", "healthcare_tech", "saas"],
            regions: &["US", "UK", "EU", "APAC"],
            languages: &["en"],
            markdown_body: r"
# Account Evidence & Dossier Protocol

## Purpose
Produce concise pre-outreach account briefs that cleanly separate verified observations from inferred hypotheses.

## Dossier Structure
1. **Verified Facts (Verbatim First)**: Capture exact public announcements, product release notes, leadership quotes, or regulatory filings with source date.
2. **Operational Inferences**: Explicitly label interpretations as hypotheses rather than established facts, with a confidence level (high, medium, low).
3. **Current Ecosystem Context**: Note visible technology choices, delivery model, and customer segment without speculative guesswork.
4. **Disqualification Flags**: Surface mergers, hiring freezes, or strategic pivots that warrant pausing outreach.

## Epistemic Hygiene
- Never invent customer counts, revenue figures, or internal architecture details.
- When public evidence is thin, state the gap plainly and recommend light discovery rather than forced personalization.
",
        },
        DeclarativeSeedSpec {
            skill_id: "rain.elephant.concise-email-framework",
            category: "email_framework",
            author_name: "Elephant Outbound Craft Collective",
            royalty_bps: 800,
            channels: &["email"],
            personas: &["ciso", "vp_engineering", "vp_sales", "head_of_ops", "cto"],
            industries: &["saas", "cybersecurity", "fintech", "devtools"],
            regions: &["US", "UK", "CA"],
            languages: &["en"],
            markdown_body: r"
# Concise Plain-Text Email Architecture

## Purpose
Write clear, human, plain-text outbound emails that busy executives can read and evaluate in under twenty seconds.

## Four-Beat Structure (Target: 55 to 90 Words)
1. **Grounded context (1 sentence)**: Reference one concrete observation relevant to the recipient's remit.
2. **Operational tension (1 sentence)**: Name the friction that usually accompanies that context.
3. **Focused outcome (1 sentence)**: State the specific operational result peers achieve, without superlatives.
4. **Low-friction question (1 sentence)**: Ask whether exploring this topic is relevant right now; avoid pushing rigid calendar demands on touch one.

## Formatting Standards
- Use plain text with short paragraphs (one to two lines each).
- Subject lines should be two to four neutral, lowercase or sentence-case words describing the topic—no clickbait, fake thread prefixes, or urgency gimmicks.
- Include only approved template placeholders such as `https://{{booking_link}}` when explicitly requested by the buyer.
- Honor opt-out preferences immediately and visibly.
",
        },
        DeclarativeSeedSpec {
            skill_id: "rain.elephant.linkedin-human-etiquette",
            category: "linkedin_etiquette",
            author_name: "Elephant Social Selling Practice",
            royalty_bps: 700,
            channels: &["linkedin"],
            personas: &["founder", "vp_product", "vp_marketing", "head_of_growth", "cto"],
            industries: &["saas", "b2b_software", "ai_infra", "fintech"],
            regions: &["US", "UK", "EU"],
            languages: &["en", "fr"],
            markdown_body: r"
# LinkedIn Conversational Etiquette

## Purpose
Build credible professional conversations on LinkedIn without triggering spam fatigue or immediate post-acceptance sales pitches.

## Interaction Principles
1. **Connection notes stay brief and honest**: Keep connection requests under 220 characters, stating shared domain context cleanly without pitching a product.
2. **Wait for reciprocal signal**: After acceptance, send at most a two-sentence note grounded in a specific topic the prospect cares about; never paste a multi-paragraph pitch deck.
3. **Write like a peer, not a broadcast**: Use natural sentence cadence, avoid emoji chains, and keep each message easy to answer on a mobile screen in five seconds.
4. **Respect silence gracefully**: Cap unanswered follow-ups at two brief touches spaced at least five business days apart, then close the loop politely.

## Language & Tone
- Match the prospect's working language when verified (for example English or French).
- Never automate fake compliments on posts you did not genuinely analyze.
",
        },
        DeclarativeSeedSpec {
            skill_id: "rain.elephant.calm-objection-navigation",
            category: "objection_handling",
            author_name: "Elephant Deal Advisory Group",
            royalty_bps: 750,
            channels: &["email", "linkedin", "reply"],
            personas: &["ae", "ciso", "vp_engineering", "procurement", "vp_sales"],
            industries: &["saas", "cybersecurity", "enterprise_it", "fintech"],
            regions: &["US", "UK", "EU"],
            languages: &["en"],
            markdown_body: r"
# Calm Objection Navigation Framework

## Purpose
Respond to buyer skepticism, timing pushback, and incumbent preferences with composure, transparency, and respect for buyer autonomy.

## Three-Step Response Pattern
1. **Acknowledge without arguing**: Validate the buyer's stated constraint plainly so they feel heard rather than handled.
2. **Clarify the underlying boundary**: Ask one concise question to distinguish genuine non-fit from a timing or scope mismatch.
3. **Offer a zero-pressure path**: Suggest either a clean future check-in date, a lightweight asynchronous summary, or an immediate polite closeout.

## Handling Common Pushback
- **Already using an incumbent**: Acknowledge the switching cost; ask whether one narrow operational gap remains unsolved.
- **Not a priority this quarter**: Confirm the right review window and refrain from manufactured urgency.
- **Send written information first**: Deliver a crisp three-bullet summary directly in the reply body rather than gating basic facts behind a call.
- **Explicit opt-out**: Confirm removal immediately in one courteous sentence with zero follow-up pitch.
",
        },
        DeclarativeSeedSpec {
            skill_id: "rain.elephant.eu-enterprise-compliance-gtm",
            category: "vertical_regional",
            author_name: "Elephant EMEA Regulatory GTM Desk",
            royalty_bps: 850,
            channels: &["email", "linkedin"],
            personas: &["ciso", "dpo", "vp_legal", "cio", "head_of_compliance"],
            industries: &["fintech", "cybersecurity", "banking", "enterprise_it"],
            regions: &["EU", "UK", "DACH", "FR"],
            languages: &["en", "fr", "de"],
            markdown_body: r"
# European Enterprise & Compliance GTM Guide

## Purpose
Adapt outbound messaging, tone, and transparency cues for regulated European enterprise buyers across EU, UK, DACH, and French markets.

## Regulatory & Cultural Standards
1. **GDPR legitimate-interest alignment**: Ensure the outreach topic strictly relates to the recipient's documented corporate role and organizational mandate.
2. **Data-minimization clarity**: Reference only public corporate information; provide a clear, frictionless opt-out instruction in every message.
3. **Regional register calibration**:
   - **DACH**: Favor precise, understated language, formal address where customary, and concrete technical or audit evidence.
   - **France**: Maintain courteous structure, crisp logic, and avoidance of overly casual hype.
   - **UK**: Keep copy direct, dry, and respectful of executive time.
4. **Procurement readiness**: Proactively mention data residency, encryption, and governance posture in plain factual terms when engaging security or legal stakeholders.
",
        },
        DeclarativeSeedSpec {
            skill_id: "rain.elephant.buyer-centric-methodology",
            category: "sales_methodology",
            author_name: "Elephant Enterprise Revenue Academy",
            royalty_bps: 700,
            channels: &["email", "linkedin", "discovery"],
            personas: &["ae", "enterprise_ae", "vp_sales", "cro"],
            industries: &["enterprise_it", "saas", "cybersecurity", "cloud_infra"],
            regions: &["US", "UK", "EU"],
            languages: &["en"],
            markdown_body: r"
# Buyer-Centric Discovery & Qualification Methodology

## Purpose
Guide multi-stakeholder enterprise progression around verifiable buyer outcomes and transparent mutual milestones instead of rep-centric stage checklists.

## Core Qualification Pillars
1. **Verified Business Impact**: Anchor the initiative to a measurable operational or financial metric the buyer already tracks internally.
2. **Decision Criteria Co-Authoring**: Surface technical, security, and commercial evaluation criteria early so surprises do not stall legal review.
3. **Consensus Mapping**: Document each stakeholder's distinct incentive—operational user, security reviewer, finance approver, and executive sponsor.
4. **Mutual Action Plan**: Work backward from the buyer's target live date with shared responsibilities and explicit go/no-go checkpoints.

## Post-Call Follow-Up Standard
- Recap the buyer's stated goals and open risks in their own words within four business hours.
- Name honest fit gaps early; walking away from poor-fit deals preserves pipeline integrity and trust.
",
        },
    ];

    let mut catalog: Vec<SkillArtifact> = declarative_specs
        .iter()
        .map(|spec| build_declarative_seed(spec, signing_key))
        .collect();

    // 10. Executable WebAssembly deterministic signal scorer
    let wasm_unsigned = SkillArtifact {
        skill_id: "rain.elephant.wasm-signal-scorer".to_string(),
        version: "1.0.0".to_string(),
        sha256: String::new(),
        ed25519_signature: String::new(),
        signing_key_id: DEFAULT_SIGNING_KEY_ID.to_string(),
        kind: SkillKind::WasmExecutable,
        category: "wasm_executable".to_string(),
        author_name: "Elephant Deterministic Scoring Engineering".to_string(),
        royalty_bps: 900,
        channels: str_vec(&["email", "linkedin", "scoring"]),
        personas: str_vec(&["ciso", "vp_sales", "vp_engineering", "head_of_growth"]),
        industries: str_vec(&["saas", "cybersecurity", "fintech", "enterprise_it"]),
        regions: str_vec(&["US", "UK", "EU", "APAC"]),
        languages: str_vec(&["en"]),
        allowed_tools: Vec::new(),
        max_wasm_fuel: 5_000_000,
        max_wasm_memory_bytes: 16 * 1024 * 1024,
        markdown_body: r"
# Deterministic WASM Signal Fit Scorer

## Purpose
Executes a pure, zero-capability WebAssembly module exporting `score(i32) -> i32` to compute a bounded `0..=100` account fit boost from a normalized signal score.

## Contract
- Non-positive inputs (`<= 0`) map deterministically to `0`.
- Positive inputs receive a `+15` signal fit boost capped strictly at `100`.
- Runs inside `wasmtime` with fuel caps, memory limits, epoch deadlines, and zero WASI or host imports.
"
        .trim()
        .to_string(),
        wasm_module_base64: None,
    };
    catalog.push(sign_skill_artifact(
        wasm_unsigned,
        Some(SEED_SIGNAL_SCORER_WASM),
        signing_key,
    ));

    catalog
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn test_signing_key() -> SigningKey {
        SigningKey::from_bytes(&[0x42; 32])
    }

    #[test]
    fn seed_catalog_contains_all_ten_required_skills_and_categories() {
        let sk = test_signing_key();
        let catalog = build_seed_rain_catalog(&sk);
        assert_eq!(catalog.len(), 10);

        let expected: Vec<(&str, &str, SkillKind)> = vec![
            (
                "rain.elephant.icp-offer-positioning",
                "icp_offer",
                SkillKind::DeclarativeMarkdown,
            ),
            (
                "rain.elephant.prospecting-hypothesis",
                "prospecting",
                SkillKind::DeclarativeMarkdown,
            ),
            (
                "rain.elephant.signal-triggered-angles",
                "signal_playbook",
                SkillKind::DeclarativeMarkdown,
            ),
            (
                "rain.elephant.account-evidence-research",
                "account_research",
                SkillKind::DeclarativeMarkdown,
            ),
            (
                "rain.elephant.concise-email-framework",
                "email_framework",
                SkillKind::DeclarativeMarkdown,
            ),
            (
                "rain.elephant.linkedin-human-etiquette",
                "linkedin_etiquette",
                SkillKind::DeclarativeMarkdown,
            ),
            (
                "rain.elephant.calm-objection-navigation",
                "objection_handling",
                SkillKind::DeclarativeMarkdown,
            ),
            (
                "rain.elephant.eu-enterprise-compliance-gtm",
                "vertical_regional",
                SkillKind::DeclarativeMarkdown,
            ),
            (
                "rain.elephant.buyer-centric-methodology",
                "sales_methodology",
                SkillKind::DeclarativeMarkdown,
            ),
            (
                "rain.elephant.wasm-signal-scorer",
                "wasm_executable",
                SkillKind::WasmExecutable,
            ),
        ];

        let mut seen_ids = HashSet::new();
        for (artifact, (exp_id, exp_cat, exp_kind)) in catalog.iter().zip(expected.iter()) {
            assert_eq!(artifact.skill_id, *exp_id);
            assert_eq!(artifact.category, *exp_cat);
            assert_eq!(artifact.kind, *exp_kind);
            assert_eq!(artifact.sha256.len(), 64);
            assert_ne!(artifact.ed25519_signature, "");
            assert_ne!(artifact.markdown_body, "");
            assert!(seen_ids.insert(artifact.skill_id.clone()));
            if *exp_kind == SkillKind::WasmExecutable {
                assert!(artifact.wasm_module_base64.is_some());
            } else {
                assert!(artifact.wasm_module_base64.is_none());
            }
        }
    }
}

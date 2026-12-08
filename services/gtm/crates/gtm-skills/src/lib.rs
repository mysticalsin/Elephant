// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room
#![forbid(unsafe_code)]

//! Clean-room Elephant GTM skill marketplace runtime, static linter,
//! cryptographic integrity verification, WebAssembly sandbox, deterministic
//! skill router, and local Rain MCP JSON-RPC 2.0 stub server.

pub mod linter;
pub mod memory_promoter;
pub mod rain_stub;
pub mod router;
pub mod seed_skills;
pub mod threat_rules;
pub mod wasm_sandbox;

pub use linter::{
    SkillLintError, SkillVerifyError, lint_skill_markdown, verify_and_lint_skill,
    verify_skill_integrity,
};
pub use memory_promoter::{
    CandidateDecision, MAX_ROYALTY_BPS, MEMORY_SKILL_PROVENANCE, MIN_PROMOTION_MEAN_SCORE,
    MIN_TASK_SUCCESS_SCORE, MemoryCandidateDraft, PromotedSkillMarkdown, apply_candidate_decision,
    evaluate_promotion_eligibility, promote_approved_memory_to_skill, scrub_memory_for_sharing,
};
pub use rain_stub::{
    AuthVerifyResult, CachedSkillEntry, EntitlementDecision, EntitlementItemRef,
    EntitlementsCheckParams, EntitlementsCheckResult, JSONRPC_ERR_INVALID_PARAMS,
    JSONRPC_ERR_INVALID_REQUEST, JSONRPC_ERR_METHOD_NOT_FOUND, JSONRPC_ERR_PII_REJECTED,
    JSONRPC_ERR_SHA256_MISMATCH, JSONRPC_ERR_SKILL_NOT_FOUND, JSONRPC_ERR_SKILL_REVOKED,
    JsonRpcError, JsonRpcRequest, JsonRpcResponse, OutcomeReportEvent, OutcomesReportParams,
    OutcomesReportResult, PublicKeyEntry, RainCacheError, RainOfflineCache, SkillFetchParams,
    SkillSearchParams, SkillSearchResult, SkillSummary, StubRainServer, UsageReportEvent,
    UsageReportParams, UsageReportResult, contains_raw_email_pii,
};
pub use router::{AbArm, SkillMatch, SkillRouteRequest, assign_ab_arm, route_skills};
pub use seed_skills::{
    DEFAULT_SIGNING_KEY_ID, SEED_SIGNAL_SCORER_WASM, SkillArtifact, SkillKind,
    build_seed_rain_catalog, canonical_signing_bytes, sha256_hex, sign_skill_artifact,
};
pub use threat_rules::{
    CORRELATION_WINDOW_SECS, MIN_HIGH_RISK_APPROVAL_DWELL_MS, RiskClass, RunSecurityVerdict,
    ThreatFinding, ThreatSeverity, TraceSignalEvent, evaluate_run_trace,
    evaluate_text_for_injection,
};
pub use wasm_sandbox::{WasmSandboxConfig, WasmSandboxError, run_wasm_score_skill};

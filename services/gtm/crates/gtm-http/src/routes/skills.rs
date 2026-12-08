// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M4 Rain Expertise Marketplace & Skills endpoints (`/v1/gtm/skills/*`).

use std::time::Instant;

use axum::Json;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use ed25519_dalek::VerifyingKey;
use gtm_db::jobs::{AppendAuditLogInput, append_audit_log};
use gtm_db::skills::{
    CachedSkillRecord, CreateExperimentInput, RainRoyaltySummary, SkillExperimentRecord,
    UpsertCachedSkillInput, create_experiment, get_cached_skill, list_cached_skills,
    list_experiments, summarize_rain_royalties, upsert_cached_skill,
};
use gtm_domain::parse_skill_frontmatter;
use gtm_skills::{
    AbArm, AuthVerifyResult, DEFAULT_SIGNING_KEY_ID, JsonRpcRequest, SkillArtifact, SkillKind,
    SkillMatch, SkillRouteRequest, SkillSearchResult, SkillSummary, StubRainServer,
    WasmSandboxConfig, assign_ab_arm, evaluate_text_for_injection, lint_skill_markdown,
    route_skills, run_wasm_score_skill, sha256_hex, sign_skill_artifact, verify_and_lint_skill,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::auth::AuthenticatedContext;
use crate::error::{ApiError, ErrorEnvelope};
use crate::state::AppState;

/// Query parameters for listing cached and Rain catalog skills.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListSkillsParams {
    pub category: Option<String>,
    #[serde(default)]
    pub include_revoked: bool,
}

/// Combined catalog response listing tenant-cached skills and Rain marketplace summaries.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillsCatalogResponse {
    pub cached_skills: Vec<CachedSkillRecord>,
    pub rain_catalog: Vec<SkillSummary>,
}

/// Summary returned after syncing and verifying signed skills from Rain.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SyncRainResponse {
    pub verified_key_id: String,
    pub synced_count: usize,
    pub synced_skills: Vec<CachedSkillRecord>,
}

/// Request body for uploading a custom declarative `SKILL.md` document.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct UploadSkillRequest {
    pub skill_markdown: String,
    #[serde(default)]
    pub personas: Vec<String>,
    #[serde(default)]
    pub industries: Vec<String>,
    #[serde(default)]
    pub regions: Vec<String>,
    #[serde(default)]
    pub languages: Vec<String>,
}

/// Request body for Glass-Box skill routing and optional deterministic A/B arm assignment.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct RouteSkillsHttpRequest {
    pub channel: Option<String>,
    pub persona: Option<String>,
    pub industry: Option<String>,
    pub region: Option<String>,
    pub language: Option<String>,
    #[serde(default)]
    pub categories: Vec<String>,
    pub limit: Option<usize>,
    pub experiment_id: Option<String>,
    pub contact_id: Option<String>,
}

/// Glass-Box routing response with ranked skill matches and optional A/B arm assignment.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct RouteSkillsHttpResponse {
    pub matches: Vec<SkillMatch>,
    pub ab_arm: Option<AbArm>,
}

/// Request body for zero-capability `wasmtime` scoring skill execution.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct WasmEvalRequest {
    pub skill_id: Option<String>,
    pub version: Option<String>,
    pub wasm_module_base64: Option<String>,
    pub input_score: i32,
    pub max_fuel: Option<u64>,
    pub max_memory_bytes: Option<usize>,
    pub epoch_timeout_ms: Option<u64>,
}

/// Result returned from a bounded `wasmtime` scoring evaluation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct WasmEvalResponse {
    pub skill_id: String,
    pub version: String,
    pub input_score: i32,
    pub output_score: i32,
    pub elapsed_ms: u64,
}

/// Query parameters for listing skill A/B experiments.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListExperimentsParams {
    pub status: Option<String>,
}

fn json_string_vec(val: &serde_json::Value, key: &str) -> Vec<String> {
    val.get(key)
        .and_then(serde_json::Value::as_array)
        .map_or_default(|arr| {
            arr.iter()
                .filter_map(serde_json::Value::as_str)
                .map(ToOwned::to_owned)
                .collect()
        })
}

/// Converts a database [`CachedSkillRecord`] into a routable [`SkillArtifact`].
pub(crate) fn cached_record_to_artifact(rec: &CachedSkillRecord) -> SkillArtifact {
    let kind = if rec.kind == "wasm_executable" {
        SkillKind::WasmExecutable
    } else {
        SkillKind::DeclarativeMarkdown
    };
    let channels = json_string_vec(&rec.routing_json, "channels");
    let personas = json_string_vec(&rec.routing_json, "personas");
    let industries = json_string_vec(&rec.routing_json, "industries");
    let regions = json_string_vec(&rec.routing_json, "regions");
    let languages = json_string_vec(&rec.routing_json, "languages");
    let allowed_tools = json_string_vec(&rec.permissions_json, "allowed_tools");

    SkillArtifact {
        skill_id: rec.skill_id.clone(),
        version: rec.version.clone(),
        sha256: rec.sha256.clone(),
        ed25519_signature: rec.ed25519_signature.clone(),
        signing_key_id: DEFAULT_SIGNING_KEY_ID.to_owned(),
        kind,
        category: rec.category.clone(),
        author_name: rec.author_name.clone(),
        royalty_bps: u32::try_from(rec.royalty_bps.max(0)).unwrap_or(0),
        channels,
        personas,
        industries,
        regions,
        languages,
        allowed_tools,
        max_wasm_fuel: 10_000_000,
        max_wasm_memory_bytes: 32 * 1024 * 1024,
        markdown_body: rec.markdown_body.clone(),
        wasm_module_base64: rec.wasm_b64.clone(),
    }
}

/// Merges active tenant-cached skills with fallback `StubRainServer` catalog skills.
pub(crate) fn build_routable_catalog(
    cached: &[CachedSkillRecord],
    rain_stub: &StubRainServer,
) -> Vec<SkillArtifact> {
    let mut catalog: Vec<SkillArtifact> = cached
        .iter()
        .filter(|s| s.entitled && !s.kill_switch_revoked)
        .map(cached_record_to_artifact)
        .collect();

    for art in rain_stub.catalog() {
        if !catalog
            .iter()
            .any(|c| c.skill_id == art.skill_id && c.version == art.version)
        {
            catalog.push(art);
        }
    }

    catalog
}

/// Lists cached skills in Postgres alongside available Rain marketplace summaries.
#[utoipa::path(
    get,
    path = "/v1/gtm/skills",
    tag = "skills",
    params(ListSkillsParams),
    responses(
        (status = 200, description = "Cached and Rain catalog skills", body = SkillsCatalogResponse)
    )
)]
pub async fn list_skills_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListSkillsParams>,
) -> Result<Json<SkillsCatalogResponse>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let cached_skills =
        list_cached_skills(&mut tx, params.category.as_deref(), params.include_revoked).await?;
    tx.commit().await?;

    let rain_catalog: Vec<SkillSummary> = state
        .rain_stub
        .catalog()
        .iter()
        .filter(|art| {
            params
                .category
                .as_deref()
                .is_none_or(|cat| art.category.eq_ignore_ascii_case(cat))
        })
        .map(SkillSummary::from)
        .collect();

    Ok(Json(SkillsCatalogResponse {
        cached_skills,
        rain_catalog,
    }))
}

/// Fetches, cryptographically verifies (Ed25519 + SHA-256), lints, and pins skills from Rain.
#[utoipa::path(
    post,
    path = "/v1/gtm/skills/sync-rain",
    tag = "skills",
    responses(
        (status = 200, description = "Verified skills pinned to cache", body = SyncRainResponse),
        (status = 422, description = "Skill signature or lint verification failed", body = ErrorEnvelope)
    )
)]
pub async fn sync_rain_skills_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
) -> Result<Json<SyncRainResponse>, ApiError> {
    // 1. Fetch pinned Ed25519 verifying key via `rain.auth.verify`.
    let auth_resp = state.rain_stub.handle_jsonrpc(&JsonRpcRequest {
        jsonrpc: "2.0".to_owned(),
        id: serde_json::json!(1),
        method: "rain.auth.verify".to_owned(),
        params: serde_json::json!({}),
    });
    let auth_val = auth_resp
        .result
        .ok_or_else(|| ApiError::internal("rain.auth.verify returned no result"))?;
    let auth_result: AuthVerifyResult = serde_json::from_value(auth_val)
        .map_err(|_| ApiError::internal("invalid rain.auth.verify response"))?;
    let key_entry = auth_result
        .public_keys
        .first()
        .ok_or_else(|| ApiError::internal("rain.auth.verify returned no signing keys"))?;
    let pub_bytes = STANDARD
        .decode(&key_entry.ed25519_pub)
        .map_err(|_| ApiError::internal("invalid base64 Ed25519 public key"))?;
    let pub_arr: [u8; 32] = pub_bytes
        .try_into()
        .map_err(|_| ApiError::internal("Ed25519 public key must be 32 bytes"))?;
    let verifying_key = VerifyingKey::from_bytes(&pub_arr)
        .map_err(|_| ApiError::internal("malformed Ed25519 verifying key"))?;

    // 2. Search catalog via `rain.skills.search`.
    let search_resp = state.rain_stub.handle_jsonrpc(&JsonRpcRequest {
        jsonrpc: "2.0".to_owned(),
        id: serde_json::json!(2),
        method: "rain.skills.search".to_owned(),
        params: serde_json::json!({ "limit": 100 }),
    });
    let search_val = search_resp
        .result
        .ok_or_else(|| ApiError::internal("rain.skills.search returned no result"))?;
    let search_result: SkillSearchResult = serde_json::from_value(search_val)
        .map_err(|_| ApiError::internal("invalid rain.skills.search response"))?;

    // 3. Fetch, verify Ed25519 + SHA-256 + static lint, and persist into `gtm.rain_skill_cache`.
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let mut synced_skills = Vec::with_capacity(search_result.items.len());

    for (idx, item) in search_result.items.iter().enumerate() {
        let fetch_resp = state.rain_stub.handle_jsonrpc(&JsonRpcRequest {
            jsonrpc: "2.0".to_owned(),
            id: serde_json::json!(idx + 10),
            method: "rain.skills.fetch".to_owned(),
            params: serde_json::json!({
                "skill_id": item.skill_id,
                "version": item.latest_version,
                "expected_sha256": item.sha256,
            }),
        });
        let artifact_val = fetch_resp
            .result
            .ok_or_else(|| ApiError::unprocessable("rain_fetch_failed", "failed to fetch Rain skill"))?;
        let artifact: SkillArtifact = serde_json::from_value(artifact_val)
            .map_err(|_| ApiError::internal("invalid SkillArtifact payload from Rain"))?;

        verify_and_lint_skill(&artifact, &verifying_key).map_err(|err| {
            ApiError::unprocessable(
                "skill_verification_failed",
                format!("skill {}@{} failed verification: {err}", artifact.skill_id, artifact.version),
            )
        })?;

        let kind_str = match artifact.kind {
            SkillKind::DeclarativeMarkdown => "declarative_markdown",
            SkillKind::WasmExecutable => "wasm_executable",
        };
        let routing_json = serde_json::json!({
            "channels": artifact.channels,
            "personas": artifact.personas,
            "industries": artifact.industries,
            "regions": artifact.regions,
            "languages": artifact.languages,
        });
        let permissions_json = serde_json::json!({
            "allowed_tools": artifact.allowed_tools,
            "max_wasm_fuel": artifact.max_wasm_fuel,
            "max_wasm_memory_bytes": artifact.max_wasm_memory_bytes,
            "signing_key_id": artifact.signing_key_id,
        });

        let cached = upsert_cached_skill(
            &mut tx,
            &UpsertCachedSkillInput {
                source: "rain".to_owned(),
                skill_id: artifact.skill_id,
                version: artifact.version,
                sha256: artifact.sha256,
                ed25519_signature: artifact.ed25519_signature,
                kind: kind_str.to_owned(),
                category: artifact.category,
                author_name: artifact.author_name,
                royalty_bps: i32::try_from(artifact.royalty_bps).unwrap_or(0),
                routing_json,
                permissions_json,
                markdown_body: artifact.markdown_body,
                wasm_b64: artifact.wasm_module_base64,
                entitled: true,
            },
        )
        .await?;
        synced_skills.push(cached);
    }

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "skills.rain_synced".to_owned(),
            target_type: "rain_catalog".to_owned(),
            target_id: key_entry.kid.clone(),
            metadata_json: serde_json::json!({ "synced_count": synced_skills.len() }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok(Json(SyncRainResponse {
        verified_key_id: key_entry.kid.clone(),
        synced_count: synced_skills.len(),
        synced_skills,
    }))
}

/// Uploads a tenant declarative `SKILL.md` after passing static linter + Beacon threat rules.
#[utoipa::path(
    post,
    path = "/v1/gtm/skills/upload",
    tag = "skills",
    request_body = UploadSkillRequest,
    responses(
        (status = 201, description = "Uploaded skill verified and pinned", body = CachedSkillRecord),
        (status = 422, description = "Skill rejected by static linter or Beacon threat rules", body = ErrorEnvelope)
    )
)]
pub async fn upload_skill_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<UploadSkillRequest>,
) -> Result<(StatusCode, Json<CachedSkillRecord>), ApiError> {
    let parsed = parse_skill_frontmatter(&req.skill_markdown)?;

    // 1. Static Markdown security linter
    lint_skill_markdown(&req.skill_markdown).map_err(|err| {
        ApiError::unprocessable("skill_lint_failed", format!("skill failed static linter: {err}"))
    })?;

    // 2. Beacon threat rules scan on injected-context surface
    let findings = evaluate_text_for_injection("skill-upload", &req.skill_markdown, "injected_context");
    if let Some(first) = findings.first() {
        return Err(ApiError::unprocessable(
            "skill_threat_blocked",
            format!(
                "skill rejected by Beacon threat rule `{}`: {}",
                first.rule_id, first.reason
            ),
        ));
    }

    let channels = if parsed.frontmatter.channels.is_empty() {
        vec!["email".to_owned()]
    } else {
        parsed.frontmatter.channels.clone()
    };

    let unsigned = SkillArtifact {
        skill_id: parsed.frontmatter.skill_id.clone(),
        version: parsed.frontmatter.version.clone(),
        sha256: sha256_hex(parsed.markdown_body.as_bytes()),
        ed25519_signature: String::new(),
        signing_key_id: "tenant-upload".to_owned(),
        kind: SkillKind::DeclarativeMarkdown,
        category: parsed.frontmatter.category.clone(),
        author_name: if parsed.frontmatter.author.is_empty() {
            auth.user_id.clone()
        } else {
            parsed.frontmatter.author.clone()
        },
        royalty_bps: 0,
        channels: channels.clone(),
        personas: req.personas.clone(),
        industries: req.industries.clone(),
        regions: req.regions.clone(),
        languages: if req.languages.is_empty() {
            vec!["en".to_owned()]
        } else {
            req.languages.clone()
        },
        allowed_tools: Vec::new(),
        max_wasm_fuel: 0,
        max_wasm_memory_bytes: 0,
        markdown_body: parsed.markdown_body,
        wasm_module_base64: None,
    };
    let signed = sign_skill_artifact(unsigned, None, &state.skill_signing_key);

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let cached = upsert_cached_skill(
        &mut tx,
        &UpsertCachedSkillInput {
            source: "uploaded".to_owned(),
            skill_id: signed.skill_id.clone(),
            version: signed.version.clone(),
            sha256: signed.sha256.clone(),
            ed25519_signature: signed.ed25519_signature.clone(),
            kind: "declarative_markdown".to_owned(),
            category: signed.category.clone(),
            author_name: signed.author_name.clone(),
            royalty_bps: 0,
            routing_json: serde_json::json!({
                "channels": signed.channels,
                "personas": signed.personas,
                "industries": signed.industries,
                "regions": signed.regions,
                "languages": signed.languages,
                "tags": parsed.frontmatter.tags,
            }),
            permissions_json: serde_json::json!({ "allowed_tools": [] }),
            markdown_body: signed.markdown_body,
            wasm_b64: None,
            entitled: true,
        },
    )
    .await?;

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "skills.uploaded".to_owned(),
            target_type: "skill".to_owned(),
            target_id: format!("{}@{}", cached.skill_id, cached.version),
            metadata_json: serde_json::json!({ "sha256": cached.sha256 }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(cached)))
}

/// Runs deterministic Glass-Box skill routing and optional `blake3` A/B arm assignment.
#[utoipa::path(
    post,
    path = "/v1/gtm/skills/route",
    tag = "skills",
    request_body = RouteSkillsHttpRequest,
    responses(
        (status = 200, description = "Ranked skill matches with Glass-Box reasons", body = RouteSkillsHttpResponse)
    )
)]
pub async fn route_skills_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<RouteSkillsHttpRequest>,
) -> Result<Json<RouteSkillsHttpResponse>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let cached = list_cached_skills(&mut tx, None, false).await?;
    tx.commit().await?;

    let catalog = build_routable_catalog(&cached, &state.rain_stub);
    let matches = route_skills(
        &catalog,
        &SkillRouteRequest {
            channel: req.channel,
            persona: req.persona,
            industry: req.industry,
            region: req.region,
            language: req.language,
            categories: req.categories,
            limit: req.limit,
        },
    );

    let ab_arm = match (req.experiment_id.as_deref(), req.contact_id.as_deref()) {
        (Some(exp_id), Some(con_id)) if !exp_id.trim().is_empty() && !con_id.trim().is_empty() => {
            Some(assign_ab_arm(&auth.tenant_id, exp_id.trim(), con_id.trim()))
        }
        _ => None,
    };

    Ok(Json(RouteSkillsHttpResponse { matches, ab_arm }))
}

/// Executes a zero-capability WebAssembly scoring skill inside `wasmtime`.
#[utoipa::path(
    post,
    path = "/v1/gtm/skills/wasm-eval",
    tag = "skills",
    request_body = WasmEvalRequest,
    responses(
        (status = 200, description = "Deterministic WASM score output", body = WasmEvalResponse),
        (status = 422, description = "WASM sandbox rejected or trapped execution", body = ErrorEnvelope)
    )
)]
pub async fn wasm_eval_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<WasmEvalRequest>,
) -> Result<Json<WasmEvalResponse>, ApiError> {
    let (skill_id, version, wasm_b64) = if let Some(b64) = req.wasm_module_base64 {
        (
            req.skill_id.unwrap_or_else(|| "inline.wasm".to_owned()),
            req.version.unwrap_or_else(|| "0.0.0".to_owned()),
            b64,
        )
    } else if let (Some(sid), Some(ver)) = (req.skill_id.as_deref(), req.version.as_deref()) {
        let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
        let cached_opt = get_cached_skill(&mut tx, sid, ver).await.ok();
        tx.commit().await?;

        if let Some(rec) = cached_opt
            && let Some(b64) = rec.wasm_b64
        {
            (rec.skill_id, rec.version, b64)
        } else {
            let art = state
                .rain_stub
                .catalog()
                .into_iter()
                .find(|a| a.skill_id == sid && a.version == ver)
                .ok_or_else(|| ApiError::not_found(format!("WASM skill `{sid}@{ver}` not found")))?;
            let b64 = art.wasm_module_base64.ok_or_else(|| {
                ApiError::bad_request(format!("skill `{sid}@{ver}` has no WASM payload"))
            })?;
            (art.skill_id, art.version, b64)
        }
    } else {
        let art = state
            .rain_stub
            .catalog()
            .into_iter()
            .find(|a| a.kind == SkillKind::WasmExecutable)
            .ok_or_else(|| ApiError::not_found("no default WASM scoring skill available"))?;
        let b64 = art
            .wasm_module_base64
            .ok_or_else(|| ApiError::internal("seed WASM skill missing payload"))?;
        (art.skill_id, art.version, b64)
    };

    let wasm_bytes = STANDARD
        .decode(wasm_b64.trim())
        .map_err(|_| ApiError::bad_request("invalid base64 in wasm_module_base64"))?;

    let defaults = WasmSandboxConfig::default();
    let cfg = WasmSandboxConfig {
        max_fuel: req
            .max_fuel
            .map_or(defaults.max_fuel, |f| f.min(defaults.max_fuel).max(1)),
        max_memory_bytes: req
            .max_memory_bytes
            .map_or(defaults.max_memory_bytes, |m| m.min(defaults.max_memory_bytes)),
        epoch_timeout_ms: req
            .epoch_timeout_ms
            .map_or(defaults.epoch_timeout_ms, |t| t.min(defaults.epoch_timeout_ms).max(1)),
    };

    let input_score = req.input_score;
    let start = Instant::now();
    let output_score = tokio::task::spawn_blocking(move || {
        run_wasm_score_skill(&wasm_bytes, input_score, &cfg)
    })
    .await
    .map_err(|_| ApiError::internal("WASM sandbox worker panicked"))?
    .map_err(|err| ApiError::unprocessable("wasm_sandbox_error", err.to_string()))?;
    let elapsed_ms = u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX);

    Ok(Json(WasmEvalResponse {
        skill_id,
        version,
        input_score,
        output_score,
        elapsed_ms,
    }))
}

/// Lists skill A/B experiments for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/skills/experiments",
    tag = "skills",
    params(ListExperimentsParams),
    responses(
        (status = 200, description = "Skill A/B experiments", body = Vec<SkillExperimentRecord>)
    )
)]
pub async fn list_experiments_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListExperimentsParams>,
) -> Result<Json<Vec<SkillExperimentRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_experiments(&mut tx, params.status.as_deref()).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates a skill A/B experiment.
#[utoipa::path(
    post,
    path = "/v1/gtm/skills/experiments",
    tag = "skills",
    request_body = CreateExperimentInput,
    responses(
        (status = 201, description = "Experiment created", body = SkillExperimentRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn create_experiment_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(input): Json<CreateExperimentInput>,
) -> Result<(StatusCode, Json<SkillExperimentRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let exp = create_experiment(&mut tx, &input).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "skills.experiment_created".to_owned(),
            target_type: "skill_experiment".to_owned(),
            target_id: exp.id.clone(),
            metadata_json: serde_json::json!({
                "name": exp.name,
                "control": format!("{}@{}", exp.control_skill_id, exp.control_version),
                "treatment": format!("{}@{}", exp.treatment_skill_id, exp.treatment_version),
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(exp)))
}

/// Returns Rain royalty summary strictly separating real sends from dry-run simulations.
#[utoipa::path(
    get,
    path = "/v1/gtm/skills/royalties",
    tag = "skills",
    responses(
        (status = 200, description = "Real vs simulated Rain royalties", body = Vec<RainRoyaltySummary>)
    )
)]
pub async fn list_royalties_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
) -> Result<Json<Vec<RainRoyaltySummary>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = summarize_rain_royalties(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

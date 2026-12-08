// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M1 CRM HTTP endpoints (`/v1/gtm/crm/*`).

use std::fmt::Write as _;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use gtm_db::crm::{
    ActivityFilter, ActivityRecord, CompanyQuery, CompanyRecord, ContactQuery, ContactRecord,
    CreateCompanyInput, CreateContactInput, CreateDealInput, CreateMentionInput,
    CreatePipelineInput, CreatePropertyDefinitionInput, DealRecord, EntityMentionsView,
    ExecuteMergeCompaniesInput, MentionRecord, MergeCompaniesPreview, MergeRecord,
    MoveDealCasInput, PipelineAggregateRecord, PipelineRecord, PropertyDefinitionRecord,
    RecordActivityInput, UpdateCompanyInput, create_company, create_contact, create_deal,
    create_mention, create_pipeline, create_property_definition, execute_merge_companies,
    get_company, get_contact, get_pipeline_aggregates, list_activities, list_companies,
    list_contacts, list_deals_board, list_mentions_for_entity, list_pipelines,
    list_property_definitions, move_deal_cas, preview_merge_companies, record_activity,
    update_company,
};
use gtm_db::jobs::{AppendAuditLogInput, append_audit_log};
use gtm_db::prospecting::{GdprErasureResult, erase_contact_gdpr};
use gtm_domain::midpoint_key;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::auth::AuthenticatedContext;
use crate::error::{ApiError, ErrorEnvelope};
use crate::state::AppState;

/// Query parameters for listing companies.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListCompaniesParams {
    pub search: Option<String>,
    pub industry: Option<String>,
    pub country_code: Option<String>,
    pub primary_domain: Option<String>,
    pub min_fit_score: Option<i16>,
    #[serde(default)]
    pub include_hidden: bool,
    pub custom_prop_key: Option<String>,
    pub custom_prop_value: Option<String>,
    pub sort_by: Option<String>,
    pub sort_dir: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

/// Request body for Phase-1 company merge preview.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct MergeCompaniesPreviewRequest {
    pub survivor_id: String,
    pub retired_ids: Vec<String>,
}

/// Request body for Phase-2 idempotent company merge execution.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct MergeCompaniesRequest {
    pub survivor_id: String,
    pub retired_ids: Vec<String>,
    pub request_key: String,
    pub merged_by: Option<String>,
}

/// Query parameters for listing contacts.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListContactsParams {
    pub company_id: Option<String>,
    pub stage: Option<String>,
    pub search: Option<String>,
    pub min_fit_score: Option<i16>,
    #[serde(default)]
    pub include_hidden: bool,
    pub sort_by: Option<String>,
    pub sort_dir: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

/// Request body for creating a CRM deal.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateDealRequest {
    pub pipeline_id: String,
    pub company_id: Option<String>,
    pub primary_contact_id: Option<String>,
    pub title: String,
    #[serde(default = "default_stage_new")]
    pub stage: String,
    #[serde(default)]
    pub amount_minor: i64,
    #[serde(default = "default_currency")]
    pub currency: String,
    pub lane_position: Option<String>,
    pub owner_user_id: Option<String>,
    pub vision_deal_room_id: Option<String>,
    #[serde(default = "default_json_object")]
    pub custom_props: serde_json::Value,
}

/// Request body for optimistic CAS deal move (`/ops`).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct MoveDealOpsRequest {
    pub target_stage: String,
    pub target_lane_position: Option<String>,
    pub prev_lane_position: Option<String>,
    pub next_lane_position: Option<String>,
    pub expected_revision: i64,
}

/// Query parameters for listing custom property definitions.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListPropertiesParams {
    pub entity_type: Option<String>,
}

/// Query parameters for listing timeline activities.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListActivitiesParams {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub deal_id: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

/// Request body for recording a CRM timeline activity.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct RecordActivityRequest {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub deal_id: Option<String>,
    pub kind: String,
    #[serde(default = "default_activity_channel")]
    pub channel: String,
    pub summary: String,
    #[serde(default = "default_json_object")]
    pub metadata_json: serde_json::Value,
    pub actor_id: Option<String>,
    pub occurred_at: Option<chrono::DateTime<chrono::Utc>>,
}

/// Query parameters for listing `@link` mentions.
#[derive(Debug, Clone, Deserialize, IntoParams)]
pub struct ListMentionsParams {
    pub entity_type: String,
    pub entity_id: String,
}

/// Request body for creating a bidirectional `@link` mention edge.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateMentionRequest {
    pub source_type: String,
    pub source_id: String,
    pub target_type: String,
    pub target_id: String,
    pub created_by: Option<String>,
}

/// Query parameters for CSV export.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct CsvExportParams {
    /// `"contacts"` (default) or `"companies"`.
    pub entity: Option<String>,
    pub limit: Option<i64>,
}

fn default_stage_new() -> String {
    "new".to_owned()
}

fn default_currency() -> String {
    "USD".to_owned()
}

fn default_activity_channel() -> String {
    "system".to_owned()
}

fn default_json_object() -> serde_json::Value {
    serde_json::json!({})
}

/// Lists CRM companies scoped to the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/companies",
    tag = "crm",
    params(ListCompaniesParams),
    responses(
        (status = 200, description = "List of companies", body = Vec<CompanyRecord>),
        (status = 401, description = "Unauthorized", body = ErrorEnvelope)
    )
)]
pub async fn list_companies_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListCompaniesParams>,
) -> Result<Json<Vec<CompanyRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_companies(
        &mut tx,
        &CompanyQuery {
            search: params.search,
            industry: params.industry,
            country_code: params.country_code,
            primary_domain: params.primary_domain,
            min_fit_score: params.min_fit_score,
            include_hidden: params.include_hidden,
            custom_prop_key: params.custom_prop_key,
            custom_prop_value: params.custom_prop_value,
            sort_by: params.sort_by,
            sort_dir: params.sort_dir,
            limit: params.limit,
            offset: params.offset,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates a new CRM company.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/companies",
    tag = "crm",
    request_body = CreateCompanyInput,
    responses(
        (status = 201, description = "Company created", body = CompanyRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope),
        (status = 401, description = "Unauthorized", body = ErrorEnvelope)
    )
)]
pub async fn create_company_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(input): Json<CreateCompanyInput>,
) -> Result<(StatusCode, Json<CompanyRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let company = create_company(&mut tx, &input).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "crm.company_created".to_owned(),
            target_type: "company".to_owned(),
            target_id: company.id.clone(),
            metadata_json: serde_json::json!({
                "name": company.name,
                "primary_domain": company.primary_domain,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(company)))
}

/// Fetches a single CRM company (transparently resolving merge aliases).
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/companies/{id}",
    tag = "crm",
    params(("id" = String, Path, description = "Company ID")),
    responses(
        (status = 200, description = "Company record", body = CompanyRecord),
        (status = 404, description = "Not found", body = ErrorEnvelope)
    )
)]
pub async fn get_company_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<CompanyRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let company = get_company(&mut tx, &id).await?;
    tx.commit().await?;
    Ok(Json(company))
}

/// Updates a CRM company.
#[utoipa::path(
    patch,
    path = "/v1/gtm/crm/companies/{id}",
    tag = "crm",
    params(("id" = String, Path, description = "Company ID")),
    request_body = UpdateCompanyInput,
    responses(
        (status = 200, description = "Company updated", body = CompanyRecord),
        (status = 404, description = "Not found", body = ErrorEnvelope)
    )
)]
pub async fn update_company_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(input): Json<UpdateCompanyInput>,
) -> Result<Json<CompanyRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let company = update_company(&mut tx, &id, &input).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "crm.company_updated".to_owned(),
            target_type: "company".to_owned(),
            target_id: company.id.clone(),
            metadata_json: serde_json::json!({ "name": company.name }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(company))
}

/// Phase-1 preview of merging retired companies into a survivor company.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/companies/merge/preview",
    tag = "crm",
    request_body = MergeCompaniesPreviewRequest,
    responses(
        (status = 200, description = "Merge impact preview", body = MergeCompaniesPreview),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn preview_merge_companies_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<MergeCompaniesPreviewRequest>,
) -> Result<Json<MergeCompaniesPreview>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let preview = preview_merge_companies(&mut tx, &req.survivor_id, &req.retired_ids).await?;
    tx.commit().await?;
    Ok(Json(preview))
}

/// Phase-2 idempotent company merge writing flat O(1) aliases and audit snapshot.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/companies/merge",
    tag = "crm",
    request_body = MergeCompaniesRequest,
    responses(
        (status = 200, description = "Merge completed", body = MergeRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn execute_merge_companies_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<MergeCompaniesRequest>,
) -> Result<Json<MergeRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let merged_by = req
        .merged_by
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| auth.user_id.clone());
    let record = execute_merge_companies(
        &mut tx,
        &ExecuteMergeCompaniesInput {
            survivor_id: req.survivor_id,
            retired_ids: req.retired_ids,
            request_key: req.request_key,
            merged_by,
        },
    )
    .await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "crm.companies_merged".to_owned(),
            target_type: "company".to_owned(),
            target_id: record.survivor_id.clone(),
            metadata_json: serde_json::json!({
                "merge_id": record.id,
                "retired_ids": record.retired_ids_json,
                "request_key": record.request_key,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(record))
}

/// Lists CRM contacts scoped to the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/contacts",
    tag = "crm",
    params(ListContactsParams),
    responses(
        (status = 200, description = "List of contacts", body = Vec<ContactRecord>),
        (status = 401, description = "Unauthorized", body = ErrorEnvelope)
    )
)]
pub async fn list_contacts_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListContactsParams>,
) -> Result<Json<Vec<ContactRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_contacts(
        &mut tx,
        &ContactQuery {
            company_id: params.company_id,
            stage: params.stage,
            search: params.search,
            min_fit_score: params.min_fit_score,
            include_hidden: params.include_hidden,
            sort_by: params.sort_by,
            sort_dir: params.sort_dir,
            limit: params.limit,
            offset: params.offset,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates a new CRM contact.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/contacts",
    tag = "crm",
    request_body = CreateContactInput,
    responses(
        (status = 201, description = "Contact created", body = ContactRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn create_contact_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(input): Json<CreateContactInput>,
) -> Result<(StatusCode, Json<ContactRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let contact = create_contact(&mut tx, &input).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "crm.contact_created".to_owned(),
            target_type: "contact".to_owned(),
            target_id: contact.id.clone(),
            metadata_json: serde_json::json!({
                "company_id": contact.company_id,
                "stage": contact.stage,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(contact)))
}

/// Fetches a single CRM contact (resolving merge aliases transparently).
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/contacts/{id}",
    tag = "crm",
    params(("id" = String, Path, description = "Contact ID")),
    responses(
        (status = 200, description = "Contact record", body = ContactRecord),
        (status = 404, description = "Not found", body = ErrorEnvelope)
    )
)]
pub async fn get_contact_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<ContactRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let contact = get_contact(&mut tx, &id).await?;
    tx.commit().await?;
    Ok(Json(contact))
}

/// Executes GDPR Art. 17 right-to-erasure on a contact and writes keyed HMAC tombstones.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/contacts/{id}/gdpr-erase",
    tag = "crm",
    params(("id" = String, Path, description = "Contact ID")),
    responses(
        (status = 200, description = "Contact erased with tombstones", body = GdprErasureResult),
        (status = 404, description = "Not found", body = ErrorEnvelope)
    )
)]
pub async fn gdpr_erase_contact_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<GdprErasureResult>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let result = erase_contact_gdpr(&mut tx, &state.gdpr_tombstone_key, &id).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "crm.contact_gdpr_erased".to_owned(),
            target_type: "contact".to_owned(),
            target_id: result.contact_id.clone(),
            metadata_json: serde_json::json!({
                "tombstones_written": result.tombstones_written,
                "cancelled_outbox_count": result.cancelled_outbox_count,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(result))
}

/// Lists CRM pipelines for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/pipelines",
    tag = "crm",
    responses(
        (status = 200, description = "List of pipelines", body = Vec<PipelineRecord>)
    )
)]
pub async fn list_pipelines_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
) -> Result<Json<Vec<PipelineRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_pipelines(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates a new CRM pipeline.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/pipelines",
    tag = "crm",
    request_body = CreatePipelineInput,
    responses(
        (status = 201, description = "Pipeline created", body = PipelineRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn create_pipeline_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(input): Json<CreatePipelineInput>,
) -> Result<(StatusCode, Json<PipelineRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let pipeline = create_pipeline(&mut tx, &input).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "crm.pipeline_created".to_owned(),
            target_type: "pipeline".to_owned(),
            target_id: pipeline.id.clone(),
            metadata_json: serde_json::json!({ "name": pipeline.name }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(pipeline)))
}

/// Fetches a Kanban board of deals ordered by `stage, lane_position COLLATE "C"`.
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/pipelines/{id}/board",
    tag = "crm",
    params(("id" = String, Path, description = "Pipeline ID")),
    responses(
        (status = 200, description = "Ordered Kanban deals", body = Vec<DealRecord>)
    )
)]
pub async fn get_pipeline_board_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<Vec<DealRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let deals = list_deals_board(&mut tx, &id).await?;
    tx.commit().await?;
    Ok(Json(deals))
}

/// Returns server-computed multi-currency stage aggregates from `gtm.v_pipeline_aggregates`.
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/pipelines/{id}/aggregates",
    tag = "crm",
    params(("id" = String, Path, description = "Pipeline ID")),
    responses(
        (status = 200, description = "Pipeline aggregates", body = Vec<PipelineAggregateRecord>)
    )
)]
pub async fn get_pipeline_aggregates_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<Vec<PipelineAggregateRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let aggs = get_pipeline_aggregates(&mut tx, Some(&id)).await?;
    tx.commit().await?;
    Ok(Json(aggs))
}

/// Creates a new CRM deal.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/deals",
    tag = "crm",
    request_body = CreateDealRequest,
    responses(
        (status = 201, description = "Deal created", body = DealRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn create_deal_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<CreateDealRequest>,
) -> Result<(StatusCode, Json<DealRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let owner_user_id = req
        .owner_user_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| auth.user_id.clone());
    let deal = create_deal(
        &mut tx,
        &CreateDealInput {
            pipeline_id: req.pipeline_id,
            company_id: req.company_id,
            primary_contact_id: req.primary_contact_id,
            title: req.title,
            stage: req.stage,
            amount_minor: req.amount_minor,
            currency: req.currency,
            lane_position: req.lane_position,
            owner_user_id,
            vision_deal_room_id: req.vision_deal_room_id,
            custom_props: req.custom_props,
        },
    )
    .await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "crm.deal_created".to_owned(),
            target_type: "deal".to_owned(),
            target_id: deal.id.clone(),
            metadata_json: serde_json::json!({
                "pipeline_id": deal.pipeline_id,
                "stage": deal.stage,
                "amount_minor": deal.amount_minor,
                "currency": deal.currency,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(deal)))
}

/// Optimistic CAS deal move across Kanban stages and fractional-index positions.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/deals/{id}/ops",
    tag = "crm",
    params(("id" = String, Path, description = "Deal ID")),
    request_body = MoveDealOpsRequest,
    responses(
        (status = 200, description = "Deal moved", body = DealRecord),
        (status = 409, description = "Revision conflict", body = ErrorEnvelope),
        (status = 404, description = "Not found", body = ErrorEnvelope)
    )
)]
pub async fn move_deal_ops_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(req): Json<MoveDealOpsRequest>,
) -> Result<Json<DealRecord>, ApiError> {
    let target_lane_position = req
        .target_lane_position
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            midpoint_key(
                req.prev_lane_position.as_deref(),
                req.next_lane_position.as_deref(),
            )
        });

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let deal = move_deal_cas(
        &mut tx,
        &MoveDealCasInput {
            deal_id: id,
            target_stage: req.target_stage,
            target_lane_position,
            expected_revision: req.expected_revision,
        },
    )
    .await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "crm.deal_moved".to_owned(),
            target_type: "deal".to_owned(),
            target_id: deal.id.clone(),
            metadata_json: serde_json::json!({
                "stage": deal.stage,
                "lane_position": deal.lane_position,
                "revision": deal.revision,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(deal))
}

/// Lists custom property definitions.
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/properties",
    tag = "crm",
    params(ListPropertiesParams),
    responses(
        (status = 200, description = "Property definitions", body = Vec<PropertyDefinitionRecord>)
    )
)]
pub async fn list_properties_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListPropertiesParams>,
) -> Result<Json<Vec<PropertyDefinitionRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_property_definitions(&mut tx, params.entity_type.as_deref()).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates a new custom property definition.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/properties",
    tag = "crm",
    request_body = CreatePropertyDefinitionInput,
    responses(
        (status = 201, description = "Property definition created", body = PropertyDefinitionRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn create_property_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(input): Json<CreatePropertyDefinitionInput>,
) -> Result<(StatusCode, Json<PropertyDefinitionRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let prop = create_property_definition(&mut tx, &input).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(prop)))
}

/// Lists CRM timeline activities.
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/activities",
    tag = "crm",
    params(ListActivitiesParams),
    responses(
        (status = 200, description = "Timeline activities", body = Vec<ActivityRecord>)
    )
)]
pub async fn list_activities_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListActivitiesParams>,
) -> Result<Json<Vec<ActivityRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_activities(
        &mut tx,
        &ActivityFilter {
            company_id: params.company_id,
            contact_id: params.contact_id,
            deal_id: params.deal_id,
            limit: params.limit,
            offset: params.offset,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Records a CRM timeline activity.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/activities",
    tag = "crm",
    request_body = RecordActivityRequest,
    responses(
        (status = 201, description = "Activity recorded", body = ActivityRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn create_activity_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<RecordActivityRequest>,
) -> Result<(StatusCode, Json<ActivityRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let actor_id = req
        .actor_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| auth.user_id.clone());
    let rec = record_activity(
        &mut tx,
        &RecordActivityInput {
            company_id: req.company_id,
            contact_id: req.contact_id,
            deal_id: req.deal_id,
            kind: req.kind,
            channel: req.channel,
            summary: req.summary,
            metadata_json: req.metadata_json,
            actor_id,
            occurred_at: req.occurred_at,
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(rec)))
}

/// Lists bidirectional `@link` mentions and backlinks for a CRM entity.
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/mentions",
    tag = "crm",
    params(ListMentionsParams),
    responses(
        (status = 200, description = "Outbound mentions and inbound backlinks", body = EntityMentionsView)
    )
)]
pub async fn list_mentions_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListMentionsParams>,
) -> Result<Json<EntityMentionsView>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let view = list_mentions_for_entity(&mut tx, &params.entity_type, &params.entity_id).await?;
    tx.commit().await?;
    Ok(Json(view))
}

/// Creates a bidirectional `@link` mention edge.
#[utoipa::path(
    post,
    path = "/v1/gtm/crm/mentions",
    tag = "crm",
    request_body = CreateMentionRequest,
    responses(
        (status = 201, description = "Mention created", body = MentionRecord)
    )
)]
pub async fn create_mention_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<CreateMentionRequest>,
) -> Result<(StatusCode, Json<MentionRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let created_by = req
        .created_by
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| auth.user_id.clone());
    let rec = create_mention(
        &mut tx,
        &CreateMentionInput {
            source_type: req.source_type,
            source_id: req.source_id,
            target_type: req.target_type,
            target_id: req.target_id,
            created_by,
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(rec)))
}

fn escape_csv_cell(raw: &str) -> String {
    let formula_safe = match raw.chars().next() {
        Some('=' | '+' | '-' | '@' | '\t' | '\r') => format!("'{raw}"),
        _ => raw.to_owned(),
    };
    if formula_safe.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", formula_safe.replace('"', "\"\""))
    } else {
        formula_safe
    }
}

/// Exports CRM contacts or companies as formula-injection-safe RFC 4180 CSV.
#[utoipa::path(
    get,
    path = "/v1/gtm/crm/export.csv",
    tag = "crm",
    params(CsvExportParams),
    responses(
        (status = 200, description = "CSV export", content_type = "text/csv", body = String)
    )
)]
pub async fn export_crm_csv_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<CsvExportParams>,
) -> Result<Response, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let entity = params
        .entity
        .as_deref()
        .unwrap_or("contacts")
        .trim()
        .to_ascii_lowercase();
    let limit = Some(params.limit.unwrap_or(200).clamp(1, 200));
    let mut csv = String::new();

    if entity == "companies" {
        csv.push_str("id,name,primary_domain,industry,country_code,employee_band,fit_score\n");
        let rows = list_companies(
            &mut tx,
            &CompanyQuery {
                limit,
                ..CompanyQuery::default()
            },
        )
        .await?;
        for c in rows {
            let _ = writeln!(
                csv,
                "{},{},{},{},{},{},{}",
                escape_csv_cell(&c.id),
                escape_csv_cell(&c.name),
                escape_csv_cell(c.primary_domain.as_deref().unwrap_or("")),
                escape_csv_cell(&c.industry),
                escape_csv_cell(&c.country_code),
                escape_csv_cell(&c.employee_band),
                c.fit_score
            );
        }
    } else {
        csv.push_str("id,company_id,full_name,title,primary_email,stage,country_code,fit_score\n");
        let rows = list_contacts(
            &mut tx,
            &ContactQuery {
                limit,
                ..ContactQuery::default()
            },
        )
        .await?;
        for c in rows {
            let _ = writeln!(
                csv,
                "{},{},{},{},{},{},{},{}",
                escape_csv_cell(&c.id),
                escape_csv_cell(c.company_id.as_deref().unwrap_or("")),
                escape_csv_cell(&c.full_name),
                escape_csv_cell(&c.title),
                escape_csv_cell(c.primary_email.as_deref().unwrap_or("")),
                escape_csv_cell(&c.stage),
                escape_csv_cell(&c.country_code),
                c.fit_score
            );
        }
    }

    tx.commit().await?;

    let mut resp = csv.into_response();
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/csv; charset=utf-8"),
    );
    Ok(resp)
}

// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Axum route modules and router assembly for Elephant GTM core.

pub mod agent;
pub mod analytics;
pub mod connections;
pub mod crm;
pub mod health;
pub mod inbox;
pub mod outreach;
pub mod prospecting;
pub mod scheduling;
pub mod skills;
pub mod webhooks;

use axum::Router;
use axum::middleware;
use axum::routing::{delete, get, post};

use crate::auth::verify_edge_hmac_middleware;
use crate::state::AppState;

/// Assembles all Edge-HMAC-authenticated `/v1/gtm/*` routes and attaches
/// [`verify_edge_hmac_middleware`].
pub fn build_authenticated_gtm_router(state: AppState) -> Router<AppState> {
    Router::new()
        // M1 CRM
        .route(
            "/v1/gtm/crm/companies",
            get(crm::list_companies_handler).post(crm::create_company_handler),
        )
        .route(
            "/v1/gtm/crm/companies/merge/preview",
            post(crm::preview_merge_companies_handler),
        )
        .route(
            "/v1/gtm/crm/companies/merge",
            post(crm::execute_merge_companies_handler),
        )
        .route(
            "/v1/gtm/crm/companies/{id}",
            get(crm::get_company_handler).patch(crm::update_company_handler),
        )
        .route(
            "/v1/gtm/crm/contacts",
            get(crm::list_contacts_handler).post(crm::create_contact_handler),
        )
        .route("/v1/gtm/crm/contacts/{id}", get(crm::get_contact_handler))
        .route(
            "/v1/gtm/crm/contacts/{id}/gdpr-erase",
            post(crm::gdpr_erase_contact_handler),
        )
        .route(
            "/v1/gtm/crm/pipelines",
            get(crm::list_pipelines_handler).post(crm::create_pipeline_handler),
        )
        .route(
            "/v1/gtm/crm/pipelines/{id}/board",
            get(crm::get_pipeline_board_handler),
        )
        .route(
            "/v1/gtm/crm/pipelines/{id}/aggregates",
            get(crm::get_pipeline_aggregates_handler),
        )
        .route("/v1/gtm/crm/deals", post(crm::create_deal_handler))
        .route("/v1/gtm/crm/deals/{id}/ops", post(crm::move_deal_ops_handler))
        .route(
            "/v1/gtm/crm/properties",
            get(crm::list_properties_handler).post(crm::create_property_handler),
        )
        .route(
            "/v1/gtm/crm/activities",
            get(crm::list_activities_handler).post(crm::create_activity_handler),
        )
        .route(
            "/v1/gtm/crm/mentions",
            get(crm::list_mentions_handler).post(crm::create_mention_handler),
        )
        .route("/v1/gtm/crm/export.csv", get(crm::export_crm_csv_handler))
        // M2 Connections Vault
        .route(
            "/v1/gtm/connections",
            get(connections::list_connections_handler).post(connections::upsert_connection_handler),
        )
        .route(
            "/v1/gtm/connections/{id}",
            get(connections::get_connection_handler).delete(connections::revoke_connection_handler),
        )
        // M3 Scheduling
        .route(
            "/v1/gtm/scheduling/pools",
            get(scheduling::list_pools_handler).post(scheduling::create_pool_handler),
        )
        .route(
            "/v1/gtm/scheduling/pools/{id}/next-host",
            post(scheduling::next_host_handler),
        )
        .route(
            "/v1/gtm/scheduling/bookings",
            get(scheduling::list_bookings_handler),
        )
        // M4 Rain & Skills
        .route("/v1/gtm/skills", get(skills::list_skills_handler))
        .route(
            "/v1/gtm/skills/sync-rain",
            post(skills::sync_rain_skills_handler),
        )
        .route("/v1/gtm/skills/upload", post(skills::upload_skill_handler))
        .route("/v1/gtm/skills/route", post(skills::route_skills_handler))
        .route("/v1/gtm/skills/wasm-eval", post(skills::wasm_eval_handler))
        .route(
            "/v1/gtm/skills/experiments",
            get(skills::list_experiments_handler).post(skills::create_experiment_handler),
        )
        .route(
            "/v1/gtm/skills/royalties",
            get(skills::list_royalties_handler),
        )
        // M5 Prospecting & Signals
        .route(
            "/v1/gtm/prospecting/signals",
            get(prospecting::list_signals_handler).post(prospecting::upsert_signal_handler),
        )
        .route(
            "/v1/gtm/prospecting/observations",
            get(prospecting::list_observations_handler)
                .post(prospecting::create_observation_handler),
        )
        .route(
            "/v1/gtm/prospecting/score",
            post(prospecting::score_fit_handler),
        )
        .route(
            "/v1/gtm/prospecting/suppressions",
            get(prospecting::list_suppressions_handler).post(prospecting::add_suppression_handler),
        )
        .route(
            "/v1/gtm/prospecting/budget",
            get(prospecting::get_budget_handler),
        )
        // M6 & M7 Outreach
        .route(
            "/v1/gtm/outreach/campaigns",
            get(outreach::list_campaigns_handler).post(outreach::create_campaign_handler),
        )
        .route(
            "/v1/gtm/outreach/mailboxes",
            get(outreach::list_mailboxes_handler).post(outreach::upsert_mailbox_handler),
        )
        .route(
            "/v1/gtm/outreach/mailboxes/{id}/health-check",
            post(outreach::mailbox_health_check_handler),
        )
        .route(
            "/v1/gtm/outreach/linkedin-accounts",
            get(outreach::list_linkedin_accounts_handler)
                .post(outreach::upsert_linkedin_account_handler),
        )
        .route(
            "/v1/gtm/outreach/linkedin-accounts/{id}/consent",
            post(outreach::linkedin_consent_handler),
        )
        .route(
            "/v1/gtm/outreach/linkedin-accounts/{id}/quarantine",
            post(outreach::linkedin_quarantine_handler),
        )
        .route(
            "/v1/gtm/outreach/outbox",
            get(outreach::list_outbox_handler),
        )
        .route(
            "/v1/gtm/outreach/outbox/draft",
            post(outreach::draft_outbox_handler),
        )
        .route(
            "/v1/gtm/outreach/outbox/{id}/approve",
            post(outreach::approve_outbox_handler),
        )
        .route(
            "/v1/gtm/outreach/outbox/{id}/reject",
            post(outreach::reject_outbox_handler),
        )
        .route(
            "/v1/gtm/outreach/outbox/{id}/dispatch",
            post(outreach::dispatch_outbox_handler),
        )
        // M8 Unified Inbox
        .route("/v1/gtm/inbox/threads", get(inbox::list_threads_handler))
        .route(
            "/v1/gtm/inbox/threads/{id}/messages",
            get(inbox::list_thread_messages_handler),
        )
        .route("/v1/gtm/inbox/ingest", post(inbox::ingest_inbox_handler))
        .route(
            "/v1/gtm/inbox/threads/{id}/handle",
            post(inbox::handle_thread_handler),
        )
        // M9 Long-Horizon Agent, Memory & Security
        .route("/v1/gtm/agent/brief", post(agent::agent_brief_handler))
        .route("/v1/gtm/agent/runs", get(agent::list_agent_runs_handler))
        .route(
            "/v1/gtm/agent/runs/{id}/traces",
            get(agent::get_run_traces_handler).post(agent::append_run_trace_handler),
        )
        .route(
            "/v1/gtm/agent/runs/{id}/lenses",
            get(agent::get_run_lenses_handler),
        )
        .route(
            "/v1/gtm/agent/runs/{id}/handoff",
            get(agent::get_run_handoff_handler),
        )
        .route(
            "/v1/gtm/agent/proposals",
            get(agent::list_proposals_handler).post(agent::create_proposal_handler),
        )
        .route(
            "/v1/gtm/agent/proposals/{id}/decide",
            post(agent::decide_proposal_handler),
        )
        .route(
            "/v1/gtm/memory/candidates",
            get(agent::list_memory_candidates_handler).post(agent::create_memory_candidate_handler),
        )
        .route(
            "/v1/gtm/memory/candidates/{id}/review",
            post(agent::review_memory_candidate_handler),
        )
        .route(
            "/v1/gtm/memory/candidates/{id}/promote",
            post(agent::promote_memory_candidate_handler),
        )
        .route(
            "/v1/gtm/memory/approved",
            get(agent::list_approved_memories_handler),
        )
        .route(
            "/v1/gtm/security/findings",
            get(agent::list_security_findings_handler),
        )
        .route(
            "/v1/gtm/security/findings/{id}/disposition",
            post(agent::update_finding_disposition_handler),
        )
        .route(
            "/v1/gtm/agent/mcp-keys",
            get(agent::list_mcp_keys_handler).post(agent::create_mcp_key_handler),
        )
        .route(
            "/v1/gtm/agent/mcp-keys/{id}",
            delete(agent::revoke_mcp_key_handler),
        )
        // M10 Analytics & Hash-Chained Audit
        .route(
            "/v1/gtm/analytics/overview",
            get(analytics::analytics_overview_handler),
        )
        .route("/v1/gtm/audit", get(analytics::list_audit_handler))
        .route("/v1/gtm/audit/verify", get(analytics::verify_audit_handler))
        .route_layer(middleware::from_fn_with_state(
            state,
            verify_edge_hmac_middleware,
        ))
}

/// Assembles top-level non-cookie machine endpoints (health probes, HMAC-signed
/// webhooks, RFC 8058 unsubscribe, propose-only MCP, and non-production Rain stub).
pub fn build_public_and_machine_router(state: &AppState) -> Router<AppState> {
    let router = Router::new()
        .route("/healthz", get(health::healthz))
        .route("/readyz", get(health::readyz))
        .route("/webhooks/cal", post(webhooks::cal_webhook_handler))
        .route("/webhooks/slack", post(webhooks::slack_webhook_handler))
        .route(
            "/webhooks/email-delivery",
            post(webhooks::email_delivery_webhook_handler),
        )
        .route(
            "/u/{token}",
            get(webhooks::unsubscribe_get_handler).post(webhooks::unsubscribe_post_handler),
        )
        .route("/mcp/v1", post(webhooks::mcp_v1_handler));

    if state.environment == "production" {
        router
    } else {
        router.route("/stub-rain/mcp/v1", post(webhooks::stub_rain_mcp_handler))
    }
}

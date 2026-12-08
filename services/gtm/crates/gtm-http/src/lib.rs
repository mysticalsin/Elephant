// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room
#![forbid(unsafe_code)]

//! Axum HTTP service, Edge HMAC middleware, `OpenAPI` 3.1 contract, and embedded
//! `SKIP LOCKED` background worker for Elephant GTM core (`services/gtm`).

pub mod auth;
pub mod error;
pub mod openapi;
pub mod routes;
pub mod state;
pub mod worker;

use axum::Router;
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::trace::TraceLayer;

use crate::auth::MAX_AUTH_BODY_BYTES;
use crate::routes::{build_authenticated_gtm_router, build_public_and_machine_router};
use crate::state::AppState;

/// Builds the complete Elephant GTM Axum [`Router`] combining Edge-HMAC-authenticated
/// `/v1/gtm/*` endpoints and top-level cryptographically authenticated machine endpoints.
pub fn build_router(state: AppState) -> Router {
    let authenticated = build_authenticated_gtm_router(state.clone());
    let public_and_machine = build_public_and_machine_router(&state);

    Router::new()
        .merge(public_and_machine)
        .merge(authenticated)
        .layer(RequestBodyLimitLayer::new(MAX_AUTH_BODY_BYTES))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

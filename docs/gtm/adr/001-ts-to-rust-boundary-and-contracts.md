# ADR 001: TypeScript-to-Rust Boundary & Single-Source Contract Generation

**Status:** `ACCEPTED`  
**Date:** 2026-12-07  
**Deciders:** Architect, Skeptic, Trust (Phase 2 Debate)

## Context
Elephant runs Vision (enterprise video library, Deal Rooms, auth, Cloudflare Access verification, SPA asset host) on Cloudflare Workers (`apps/api`) backed by D1/R2/Vectorize/Workflows. All new Selix-class GTM core services (CRM, sequencer, delivery workers, enrichment, Rain/MCP gateway, agent loop) run in Rust (`services/gtm/`). We need a strict zero-drift boundary that never duplicates types, never puts GTM business logic in TypeScript, and never weakens Vision's CSRF or RBAC guarantees.

## Options Considered
1. **Rust `utoipa` (OpenAPI 3.1) -> `openapi-typescript` + generated typed client over HTTP/JSON.**
2. **Protobuf / gRPC-Web (Connect) between Cloudflare Workers and Rust.**
3. **Hand-maintained shared Zod + Rust `serde` types.** (Rejected: violates single-source contract rule.)

## Decision
1. **Contract Generation:** Use **`utoipa`** in `services/gtm/crates/gtm-http/` to derive OpenAPI 3.1 directly from Rust `serde` DTOs and Axum handlers. A build binary `gtm-openapi` emits `packages/gtm-contract/openapi.json`, and `openapi-typescript` generates `packages/gtm-contract/src/generated.ts`. CI runs regeneration + `git diff --exit-code` so contract drift breaks the build.
2. **Namespace & Vision Isolation:** Vision routes (`/api/*` existing) and D1 migrations (`0001`–`0038`) stay 100% untouched. The Worker mounts a thin transparent proxy at **`/api/v2/gtm/*`** forwarding to Rust `/v1/*`. Dedicated RBAC sections (`gtm.crm`, `gtm.outreach`, `gtm.inbox`, `gtm.agent`, `gtm.connections`, `gtm.skills`, `gtm.analytics`) are registered in `packages/core/src/access/roles.ts` rather than overloading `bid`.
3. **Signed Identity Propagation (Edge -> Rust):** The Worker authenticates browser requests via Vision session / Cloudflare Access JWT, strips any inbound `X-Elephant-*` headers, and signs `X-Elephant-Ctx-Version`, `X-Elephant-Key-Id`, `X-Elephant-Tenant-Id`, `X-Elephant-User-Id`, `X-Elephant-Role`, `X-Elephant-Sections`, `X-Elephant-Principal-Type`, `X-Elephant-Request-Id`, `X-Elephant-Timestamp`, and `X-Elephant-Body-Sha256` with HMAC-SHA256 (`GTM_INTERNAL_HMAC_SECRET`, dual-key rotation via `kid`). Rust verifies constant-time signature, body hash, and `|now - ts| <= 30s`.
4. **CSRF Preservation for Machine Routes:** Keep `apps/api/src/middleware/csrf.ts` unchanged on all `/api/*` paths. Mount signed machine/public endpoints outside cookie auth: `/webhooks/cal`, `/webhooks/slack`, `/webhooks/email-delivery`, `/u/:token`, and `/mcp/v1` (scoped bearer API key only, cookies ignored).

## Reason
Cloudflare Workers are native HTTP/JSON runtimes where `utoipa` + OpenAPI 3.1 gives zero-overhead single-source typing for both `apps/api` and `apps/web` without gRPC-Web framing overhead. Mounting machine routes outside `/api/*` keeps Vision's CSRF invariant intact without fragile route exclusions.

## What Would Reverse This Decision
- Sustained Edge-to-Rust payload serialization overhead exceeding `8 ms` p95 on binary/streaming workloads (would justify gRPC/Connect for internal Rust-to-Rust or streaming paths).
- Splitting `services/gtm/` into multiple independently deployed Rust microservices requiring typed internal RPC (would adopt Protobuf strictly for Rust-to-Rust communication).

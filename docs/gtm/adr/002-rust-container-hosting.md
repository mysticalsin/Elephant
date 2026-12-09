# ADR 002: Container Hosting & Runtime Topology for Rust GTM Services

**Status:** `ACCEPTED (Managed Cloud Vendor Choice PROVISIONAL — Stop and Ask Tony before production spend)`  
**Date:** 2026-12-07  
**Deciders:** Architect, Skeptic, Trust (Phase 2 Debate)

## Context
Cloudflare Workers cannot run long-lived IMAP/Gmail delta pollers, `SKIP LOCKED` sequencer workers, DNS/RDAP deliverability probes, or pre-connect IP-pinned SSRF resolution (`packages/cf/src/net/pinned-fetch.ts:10-12`). At the same time, Skeptic showed that splitting a small team across many microservices creates severe CI and ops drag.

## Options Considered
1. **Single Rust Binary (`gtm-core` with `serve-api`, `serve-worker`, `serve-all` modes) deployed via Self-Hosted Docker Compose / Helm (EU) + Fly.io EU (`fra`/`ams`) reference cloud host.**
2. **Cloudflare Containers (`VisionMedia` DO container pattern).** (Rejected for GTM: cold starts on sleep, no static egress IPs, awkward private VPC/PgBouncer mesh for always-on pollers.)
3. **Railway / Render managed PaaS.** (Rejected: weaker egress network isolation, no native static egress IP or private WireGuard mesh, weaker EU residency controls.)
4. **Separate microservice binaries per domain (`crm`, `sequencer`, `inbox`, `agent`, `skills`).** (Rejected for v1: premature operational sprawl.)

## Decision
1. **Single Deployable Binary (`gtm-core`):** Compile the modular hexagonal workspace (`services/gtm/`) into one distroless OCI image exposing subcommands:
   - `gtm-core serve-all` (dev, CI, single-node self-hosted Docker Compose)
   - `gtm-core serve-api` (horizontally scaled warm HTTP/MCP/webhook replicas)
   - `gtm-core serve-worker` (long-running Tokio daemon with Postgres lease leadership for singleton crons, removing any external cron service).
2. **Deployment Targets:**
   - **Primary Enterprise / Dev Target:** Self-hosted Docker Compose (`docker-compose.gtm.yml`) and Kubernetes Helm chart in customer EU VPC.
   - **Reference Managed Cloud Host (PROVISIONAL pending Tony spend sign-off):** Fly.io EU (`fra`/`ams`) with 6PN private WireGuard mesh, dedicated static egress IP, `min_machines_running = 2`.
3. **Network & Egress Security:**
   - `serve-api` egress restricted to Postgres/PgBouncer, Cal.diy private mesh, Rain API, Slack API, and approved EU LLM endpoints.
   - `serve-worker` routes all external HTTP through `gtm-net::PinnedHttpClient` (`hickory-resolver` pre-connect DNS resolution blocking RFC 1918, loopback, link-local, metadata `169.254.169.254`, IPv4-mapped IPv6, and pinning resolved IPs directly via `reqwest::ClientBuilder::resolve_to_addrs`).

## Reason
Compiling one binary with clean internal crate boundaries delivers hexagonal modularity without distributed-systems ops overhead, eliminates external cron failure planes, preserves Vision's EU jurisdiction (`jurisdiction: "eu"`), and solves Cloudflare Workers' DNS-rebinding blind spot.

## What Would Reverse This Decision
- CPU-heavy WASM/enrichment workers contending with HTTP latency under load (resolved first by running separate `serve-api` and `serve-worker` replicas from the same image; only split binaries if independent release cadences are needed).
- Customer requirement for AWS ECS/EKS or GCP Cloud Run EU deployment (portable distroless OCI image supports switching cloud hosts with zero code changes).

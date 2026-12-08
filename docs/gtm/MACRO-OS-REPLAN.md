# Elephant Macro OS: Architecture Replan & Systems Analysis

**Date:** 2026-12-08  
**Platform:** Elephant (Rain GTM & Collaborative Revenue OS)  
**Deployment:** `https://elephant.tony-walteur.workers.dev` (Locked to 3 founders)  
**Status:** Active Execution Blueprint

---

## 1. Executive Recommendation

Rebuild Elephant from a multi-tab GTM + legacy PreSales app into **Elephant Macro OS**: a desktop-class web workspace modeled clean-room on Macro's tiling OS ergonomics (`48px` outer icon rail, collapsible `256px` sidebar, tiling split-pane view, `Cmd+K` universal composer, `C` create launcher, floating `320px` inspector, curved-spine multiplayer chat, unified inbox, docs, tasks, and calendar) united with five revenue superpowers:

1. **Vision Video & Screening Engine** (video library, HLS streaming, tracked screenings `/s/:token`, documents `/files/:token`, knowledge).
2. **Native DocuSign-Class E-Signature Studio** (`/sign` staff studio + `/esign/:token` public signing room with canvas signature pad, drag/place fields, SHA-256 tamper-evident hash, Certificate of Completion, and automatic CRM Deal `won` progression).
3. **Complete Aria LinkedIn Token & Chrome Bridge** (long-lived SHA-256 hashed `elbr_` Bearer token, CSRF-clean `/bridge/linkedin/{poll,result,profile-read,clip}` endpoints, Voyager planner with automatic DM-to-Invite fallback, synced conversations, and 1-click CRM profile clipping).
4. **LM Studio Sovereign Local + Cloud Hybrid AI Generator** (browser-direct `http://localhost:1234/v1` local GPU inference with targeted private-only CSP + server-side OpenAI-compatible remote proxy + Cloudflare Workers AI + Anthropic + Gemini).
5. **Standalone High-Craft Landing Page Studio (`/landings`)** decoupled completely from Bids, integrating LM Studio / Cloud generation, bespoke Rain Soul themes, native Vision Video reels, live `/book/:slug` scheduling embeds, and DocuSign NDA/order CTAs.

All **PreSales and Bid** workspaces (`Bid Pipeline`, `Company facts`, `RFP Solver`, legacy PreSales tabs) are removed cleanly from UI, router, and API while preserving database migration history and `@vision/cf/bids/office` exports. All `Mantu` and `Amaris` references remain `Rain`.

---

## 2. Systems Thinking Analysis

### Target
Decide the structural architecture that multiplies founder deal velocity and daily workspace adoption across Tony, Vincent, and Yanez without breaking Cloudflare edge deployment, private-only security guarantees, or Vision video playback.

### System Boundary & Actors
- **Founders (Tony, Vincent, Yanez):** Want one fast tab where chat, email, LinkedIn, CRM, video proof, landing pages, and contracts stay side by side.
- **Prospects / Buyers:** Open public links (`/s/:token`, `/p/:slug`, `/book/:slug`, `/esign/:token`); judge Rain in under 5 seconds by polish and friction.
- **LinkedIn / Browser Runtime (Aria Extension):** Enforces rate caps, DOM/Voyager session rules, and Chrome extension origin policies.
- **Local GPU / AI Runtime (LM Studio + Cloud):** Balances zero-cost private local generation (`localhost:1234`) against always-on edge fallback (Workers AI / Claude / Gemini).
- **Cloudflare Worker Edge Runtime:** Enforces strict CSP, CSRF on `/api/*`, SQLite Durable Object persistence (`ElephantStore`), and bundle budgets.

### Structural Loops & Delays
- **Reinforcing Loop R1 (Unified Context -> Deal Velocity -> Closed Revenue):** Signal arrives via Aria LinkedIn Bridge or Unified Inbox -> surfaces in `#gtm-outbound` Chat -> founder splits pane (`\`) to inspect CRM + launch Selix/LM Studio draft with Vision Video + bespoke `/p/:slug` landing page + `/book/:slug` link -> buyer books & signs `/esign/:token` -> Deal auto-moves to `won` and posts proof in `#wins`.
- **Balancing Loop B1 (Outreach Trust & Deliverability):** Human approval queue + Aria daily LinkedIn caps + CAS at-most-once leases prevent account restriction and spam erosion.
- **Balancing Loop B2 (Surface Complexity vs. Speed):** Deleting 17 PreSales/Bid routes and unifying navigation under a `48px` rail + split pane eliminates tab sprawl and keeps the Vite entry bundle lean.
- **Key Delay:** Local LM Studio availability varies per machine/network. Mitigation: auto-detect `localhost:1234` with 1.5s timeout and seamless fallback to remote LM Studio URL or Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`).

### War-Game Summary
| Actor | Goal | Cheapest Move | Our Counter-Move | Signal |
|---|---|---|---|---|
| **LinkedIn anti-abuse** | Block automated scraping | Throttle burst requests or reject non-connected DMs | Aria `policy.ts` daily caps + human approval + automatic DM-to-Invite fallback | `NOT_CONNECTED` / `RATE_LIMITED` outcome codes in bridge telemetry |
| **Browser security / CORS / CSRF** | Reject cross-origin calls | Block `chrome-extension://` on `/api/*` and block `localhost:1234` under `connect-src 'self'` | Mount extension API at `/bridge/linkedin/*` with Bearer `elbr_` SHA-256 auth; allow `localhost:1234` in `connect-src` ONLY on private staff routes | 0 CORS/CSP console errors in live Chromium audit |
| **Busy Founder** | Zero friction daily workflow | Fall back to Slack + external DocuSign + external landing builders | Split-pane Macro shell + `C` launcher + `⌘K` universal input + 1-click contract/landing links | Founders run chat, outreach, videos, and signing inside one tab |
| **Skeptical Enterprise Buyer** | Verify authenticity before signing | Abandon generic/cluttered landing or sketchy signature link | Bespoke Rain Soul aesthetic, Vision video proof, live booking, and SHA-256 Certificate of Completion on `/esign/:token` | Signed completion rate and certificate downloads |

### Meadows Leverage Applied
- **Level 6 (Information Flows):** Global `@mention` entity graph (`@company`, `@contact`, `@deal`, `@video`, `@envelope`, `@landing`, `@Selix`) + tiling split-pane view removes the wall between communication and revenue execution.
- **Level 5 (System Rules):** Cryptographic Bearer isolation for `/bridge/linkedin/*`, strict fail-closed token validation on `/api/public/sign/:token` and `/api/public/book/:slug`, and `Referrer-Policy: no-referrer` on `/esign/:token`.
- **Level 3 (System Goal):** Shift from "Bid/PreSales submission factory" to "Founder-led Collaborative GTM & Closing OS".

### Red Team & Premortem Safeguards
1. **Internal Failure (Bundle Bloat / Regression):** Guarded by keeping all new workspaces lazy-loaded via `lazyGatedComponent` / `lazyPage`, keeping `@vision/core` out of the entry chunk, and verifying `bundle-budget.test.ts`.
2. **External Failure (Public Data Leak under `PRIVATE_ONLY=true`):** Guarded by exact path regex exemptions on `/api/public/book/:slug` and `/api/public/sign/:token` only; zero CRM lists or tenant IDs ever returned to public tokens.
3. **Systemic Failure (PreSales Deletion Breaking Shared Office/Migrations):** Guarded by preserving `@vision/cf/bids/office` (DOCX/PPTX export), keeping D1 migration files intact, and preserving `@vision/core` section IDs for schema compatibility while removing all Bid/PreSales routes, nav entries, and API handlers.

---

## 3. Clean-Room Implementation Architecture (5 Non-Overlapping Tracks)

| Track | Scope | Key Modules |
|---|---|---|
| **Track A (Foundation)** | Delete PreSales & Bid UI/API, decouple Landing Factory, add new `ElephantStore` collections, harden CSP/Paths for LM Studio & `/esign/:token` | `apps/api/src/gtm-embedded/store.ts`, `apps/api/src/paths.ts`, `apps/api/src/middleware/security-headers.ts`, `apps/api/src/routes/landing-factory.ts`, `apps/api/src/app.ts` |
| **Track B (Macro OS)** | Outer `48px` icon rail, collapsible `256px` sidebar, tiling split-pane (`\`), Focus Mode (`Shift+Esc`), `C` Create Launcher, `⌘K` Universal Palette, Floating Info Panel (`]`), Multiplayer Chat (`/chat`) with curved inline thread spines & `@Selix`, Macro Docs (`/docs`), Tasks (`/tasks`), Calendar (`/calendar`) | `apps/api/src/gtm-embedded/macro-workspace.ts`, `apps/web/src/components/shell/*`, `apps/web/src/routes/macro/*` |
| **Track C (DocuSign)** | Full Envelope Studio (`/sign`) with PDF/template authoring, drag/place fields, CRM signers, send/void, SHA-256 Certificate of Completion, auto Deal `won` + `#wins` post, and public Signing Room (`/esign/:token`) with HTML5 Canvas signature pad | `apps/api/src/gtm-embedded/docusign.ts`, `apps/api/src/routes/public-sign.ts`, `apps/web/src/routes/sign-studio.tsx`, `apps/web/src/routes/sign-public.tsx`, `apps/web/src/components/sign/SignaturePad.tsx` |
| **Track D (Aria LinkedIn)** | Full Aria engine (`voyager`, `planner`, `policy`, `outcome`), long-lived `elbr_` SHA-256 Bearer tokens, `/bridge/linkedin/{poll,result,profile-read,clip}`, updated MV3 Chrome Extension, and full `<Onboarding />`, `<ConnectionBar />`, `<ThreadView />`, `<ProfileLookup />` UI | `apps/api/src/gtm-embedded/linkedin-bridge.ts`, `apps/api/src/routes/linkedin-bridge-public.ts`, `extensions/elephant-linkedin-bridge/*`, `apps/web/src/components/gtm/LinkedInOutreachPanel.tsx` |
| **Track E (LM Studio + Landings)** | Sovereign LM Studio local (`localhost:1234/v1`) + remote proxy + Workers AI / Claude / Gemini generator with live `tok/s` telemetry, plus Amazing Standalone Landing Studio (`/landings`) with 4 Rain Soul themes, inline editing, Vision Video, `/book/:slug`, and DocuSign embeds | `apps/api/src/gtm-embedded/ai-gateway.ts`, `apps/web/src/lib/lm-studio.ts`, `apps/web/src/components/ai/LmStudioModal.tsx`, `apps/web/src/routes/landings.tsx`, `apps/web/src/components/landings/AmazingLandingStudio.tsx` |

---

## 4. Falsifiable Predictions & Tripwires

1. **P1 (0.85 confidence, due 2026-12-15):** All 18+ authenticated & public Elephant Macro OS routes load in live Chromium with 0 console errors, 0 5xx responses, 0 `Mantu`/`Amaris` strings, and 0 PreSales/Bid navigation entries. *Tripwire:* Any route fails live verification -> block deploy and fix before release.
2. **P2 (0.80 confidence, due 2026-12-22):** Founders complete an end-to-end deal loop (Chat `@Selix` -> LinkedIn/Email Outreach -> Landing Page `/p/:slug` -> Booking `/book/:slug` -> DocuSign `/esign/:token` -> Deal `won`) inside Elephant without switching to external DocuSign or standalone page builders. *Tripwire:* If any step requires manual copy-paste outside Elephant, prioritize tightening that link.
3. **P3 (0.75 confidence, due 2026-12-22):** Local LM Studio (`localhost:1234/v1` with CORS enabled) connects directly from `https://elephant.tony-walteur.workers.dev` with zero CSP blocks, falling back automatically to Workers AI in under 2 seconds when LM Studio is offline. *Tripwire:* If browser Private Network Access prompts block `localhost`, switch default local bridge to Cloudflare Tunnel HTTPS URL via `/api/v2/gtm/ai/complete`.

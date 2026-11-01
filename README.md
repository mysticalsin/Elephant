# Vision

Vision is a secure enterprise video library: upload, organise and stream internal video behind single sign-on, with access control enforced on every request. It runs on Cloudflare Workers and is built to port to Node/Azure later without rewriting the core.

## Layout

| Path            | Package        | Purpose                                     |
| --------------- | -------------- | ------------------------------------------- |
| `apps/api`      | `@vision/api`  | HTTP API (Worker entrypoint)                |
| `apps/web`      | `@vision/web`  | Web client                                  |
| `packages/core` | `@vision/core` | Domain logic, runtime-agnostic              |
| `packages/db`   | `@vision/db`   | Schema and data access                      |
| `packages/cf`   | `@vision/cf`   | Cloudflare adapters (storage, queues, etc.) |

Design spec: `docs/specs/2026-10-31-vision-design.md`.

## Prerequisites

- Node 22
- npm (workspaces)

## Commands

```bash
npm install        # install all workspaces
npm run typecheck  # tsc --noEmit in every package
npm run lint       # eslint
npm test           # vitest in every package
npm run build      # build packages that define a build
npm run dev        # local dev (not configured yet)
npm run e2e        # end-to-end tests (not configured yet)
npm run deploy     # deploy (not configured yet)
```

The npm cache lives in `.cache/npm` (see `.npmrc`).

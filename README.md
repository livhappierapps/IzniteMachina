# Iznite Machina

Portable, hardened memory and continuity layer for LivHappier Apps (formerly Memory Machine).

> **Deployment status:** Production currently still deploys `memory-machine-api` from `livhappierapps/memory-machine`. Render has not been repointed to this repository yet.

## Repository layout

### Active runtime (ported from the hardened `memory-machine` rebuild)
- `apps/api/` — Hono REST API (`/healthz`, `/v1/*`), Clerk session auth with fail-closed `ALLOWED_CLERK_USER_IDS`, Middleman service-key hash (`x-mm-service-key`) & Clerk M2M JWT auth, rate limiting, request body caps, Zod 4 validation, streaming chat-export JSON import, and crash-safe import recovery (`POST /v1/imports/:id/retry`).
- `apps/mobile/` — Expo / React Native client with Clerk sign-in and chunked archive upload.
- `packages/db/` — Drizzle ORM schema and Postgres migrations (`users`, `memories`, `import_jobs`, `import_files`).
- `packages/import/` — Streaming zip & chat-export parser (Grok, ChatGPT, Claude) with bounded memory.
- `packages/api-client/` — Typed fetch client for mobile and integrations.
- `packages/theme/` — Shared cyberpunk theme tokens (pink+turquoise, purple+gold).
- `render.yaml` — Provider-neutral Render blueprint (all secrets/IDs use `sync: false`).

### Reference only (not part of the active build)
- `legacy-source/` and the root audit/planning docs (`START-HERE.md`, `DEEP-AUDIT-2026-12-15.md`, `BUILD-ORDER.md`, etc.) are **reference only**, preserved from the Dec 15 field kit. Do not deploy `legacy-source/` — it has open P0/P1 audit findings documented in `DEEP-AUDIT-2026-12-15.md`. Useful legacy capabilities (MCP server, per-user field encryption, semantic search/pgvector, deletion workflow, snapshots) are tracked for selective rebuild after audit remediation.

## Quick start

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm --filter "@iznite-machina/api..." build
```

## Environment variables

See `apps/api/.env.example` and `apps/mobile/.env.example` for every variable name (no values committed). Never commit `.env*` files, API keys, database URLs, Clerk Frontend API URLs, user/machine IDs, or persona data.

## Contract compatibility

All HTTP routes (`/healthz`, `/v1/me`, `/v1/memories`, `/v1/profile`, `/v1/imports/*`), environment variable names, and the Middleman authentication contract (`x-mm-service-key` / Clerk M2M scopes) match the live `memory-machine-api` service.

# Project map

## Repository shape

This is a pnpm TypeScript monorepo.

| Path | Responsibility | Where to work |
|---|---|---|
| `artifacts/api-server/` | Express API, authentication middleware, business logic, MCP | Backend/API/security changes |
| `artifacts/happier-ai-vault/` | React + Vite browser client | Web UI and web experience |
| `artifacts/memory-machine-mobile/` | Expo / React Native app | Android and iOS client |
| `artifacts/mockup-sandbox/` | UI/component preview app | Disposable UI experiments; decide whether to keep |
| `lib/db/` | Drizzle schema, database connection, migrations | Database structure and persistence |
| `lib/api-spec/` | OpenAPI contract and code generation | API contract changes |
| `lib/api-zod/` | Generated Zod validators/types | Usually generated; edit source contract instead |
| `lib/api-client-react/` | Generated React API hooks | Usually generated; edit source contract instead |
| `scripts/` | Migration and utility scripts | Audited maintenance tasks |

## Backend: important files

| File | Purpose | Change here when… |
|---|---|---|
| `artifacts/api-server/src/app.ts` | Express app, middleware, CORS, background jobs | Changing global middleware, origins, API setup |
| `artifacts/api-server/src/routes/index.ts` | Route mounting | Adding/removing API route modules |
| `artifacts/api-server/src/routes/mcp.ts` | MCP server and tools | Changing AI-facing memory tools |
| `artifacts/api-server/src/routes/import.ts` | Import/export HTTP routes | Changing import endpoints |
| `artifacts/api-server/src/lib/import-stream.ts` | Import parsing/batching/progress | Changing ZIP/JSON ingestion |
| `artifacts/api-server/src/lib/memory.ts` | Memory retrieval and ranking | Changing what memories an AI receives |
| `artifacts/api-server/src/lib/field-crypto.ts` | Per-user field encryption | Changing encrypted field format/key derivation |
| `artifacts/api-server/src/lib/crypto-utils.ts` | OTPs, signed tokens, crypto helpers | Changing confirmation/token security |
| `artifacts/api-server/src/lib/snapshot.ts` | Snapshot/restore/expiry | Changing backup and restore behavior |
| `artifacts/api-server/src/routes/deletion-requests.ts` | Deletion requests and delayed deletion | Changing user deletion lifecycle |
| `artifacts/api-server/src/lib/audit.ts` | Audit events | Changing security/audit trail |

## Database: important files

| File | Purpose |
|---|---|
| `lib/db/src/schema/threads.ts` | Threads, ownership, profile, `deletedAt` |
| `lib/db/src/schema/messages.ts` | Message content and summaries |
| `lib/db/src/schema/embeddings.ts` | pgvector embeddings (documented via raw SQL) |
| `lib/db/src/schema/profiles.ts` | Per-profile provider and retrieval settings |
| `lib/db/src/schema/settings.ts` | User-level settings and MCP token |
| `lib/db/src/schema/deletion-requests.ts` | Pending/confirmed deletion workflows |
| `lib/db/src/schema/snapshots.ts` | Snapshot records |
| `lib/db/src/schema/trusted-devices.ts` | Device trust records |
| `lib/db/src/schema/audit-events.ts` | Security/audit records |

## Web client: useful starting points

- `artifacts/happier-ai-vault/src/pages/` — main pages.
- `src/components/vault/` — thread list, chat area, import UI.
- `src/components/vault/bulk-import-dialog.tsx` — bulk import interface.
- `src/hooks/use-chat-stream.ts` — streaming chat behavior.
- `src/contexts/profile-context.tsx` — active profile state.

## Mobile client: useful starting points

- `artifacts/memory-machine-mobile/app/` — Expo Router screens.
- `app/(tabs)/settings.tsx` — provider/model and memory settings.
- `components/ImportSheet.tsx` — import UI.
- `contexts/ProfileContext.tsx` — active profile state.
- `app/_layout.tsx` — root providers and auth setup.

## API contract / generated code

The intended flow appears to be:
1. Edit `lib/api-spec/openapi.yaml`.
2. Run the API spec package's codegen command.
3. Review generated changes in `lib/api-zod/` and `lib/api-client-react/`.
4. Update backend route implementation and tests.
5. Update clients.

Do not hand-edit generated files unless the generation process is deliberately changed and documented.

## Where to start for common jobs

- Fix memory being returned after deletion → `lib/memory.ts`, deletion route, embeddings and snapshots; add regression tests.
- Add an MCP memory tool → `routes/mcp.ts`, auth/ownership checks, API tests, tool documentation.
- Add a new provider → `lib/ai-provider.ts`, provider-specific adapters, profile schema/settings UI, tests.
- Improve import speed/reliability → `lib/import-stream.ts`, import route, web dialog, mobile import sheet.
- Change encrypted fields → `lib/field-crypto.ts`, migration script, tests, recovery/rotation plan.
- Change database structure → `lib/db/src/schema/`, then migration strategy and tests.

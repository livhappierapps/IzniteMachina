# Iznite Machina — deep static audit

**Audit date:** 2026-12-15  
**Source reviewed:** `legacy-source/` (231 files) inside the Field Kit ZIP  
**Audit type:** source-level security and architecture review; no live system access  
**Status:** findings recorded; remediation not yet applied to application source

## Executive result

**Do not treat this snapshot as ready for production, real user data, or an unattended public deployment.** The scan found several concrete data-deletion and import-resource issues that should be fixed and regression-tested before release. This was a static audit, not a penetration test or a certification.

The most important confirmed issue is that soft-deleted conversations are still eligible for some AI memory retrieval paths and MCP read tools. That can cause content a user believes deleted to be supplied to an AI or returned through the connector. The import workflow also lacks adequate aggregate resource limits and upload ownership binding, and expands ZIP data in memory without defensive archive limits.

## Findings by priority

### P0 — Deleted conversations can re-enter AI context

**Confirmed.** `artifacts/api-server/src/lib/memory.ts` builds `otherThreadsBase` from owner, profile, archived state, and current-thread exclusion, but does not include `isNull(threadsTable.deletedAt)` (around lines 107–118). The same base condition feeds pinned and recent retrieval. The semantic SQL query also omits `t.deleted_at IS NULL` (around lines 176–179). `loadThreadSnippet()` then loads messages by thread ID without rechecking the parent thread's deletion state (around lines 54–77).

**Impact:** a soft-deleted conversation can still be selected for memory injection and its message text can be decrypted and placed into an AI request. This is a privacy and deletion-contract failure.

**Required fix:** define one canonical active-thread predicate and apply it to pinned, semantic, recent, snippet-loading, and any other retrieval paths. Make the snippet loader independently verify owner and non-deleted status. Ensure embeddings cannot make deleted source messages eligible.

**Required tests:** deleted pinned thread, deleted semantic match, deleted recent thread, direct snippet load, and deleted thread with extant embeddings must never appear in context. Include a cross-user control case.

### P0 — MCP direct reads do not consistently reject deleted threads

**Confirmed.** Some MCP list/search/date queries filter `deletedAt`, but `get_conversation` and `get_memory_summary` fetch a thread by ID and owner without a deleted-state predicate (around lines 344–357 and 435–448 in `routes/mcp.ts`). `get_pinned_memories` also filters by owner and pinned status but not `deletedAt` (around lines 397–400).

**Impact:** a caller with the user's MCP token may still retrieve content from a soft-deleted conversation by ID, summary, or pinned listing.

**Required fix:** add the canonical non-deleted predicate to every MCP thread read and ensure child message reads are only reached after that check. Keep ownership checks in every query.

**Required tests:** direct MCP read, summary, and pinned listing for deleted thread; verify no title, metadata, or message content leaks.

### P1 — Import upload lifecycle lacks strong ownership and resource controls

**Confirmed gaps in `artifacts/api-server/src/routes/import.ts`:** each chunk is capped at 12 MiB, but there is no aggregate upload byte quota, per-user upload quota, or persisted upload session tied to the authenticated user. Temporary directories are keyed only by the client-supplied UUID (around lines 17–29 and 53–70). `chunkIndex` is checked for finite/nonnegative but not integer or bounded against `totalChunks`; the chunk endpoint does not cap `totalChunks` (around lines 53–58). Finalization accepts up to 10,000 chunks (around lines 92–100), but does not verify the upload session belongs to the caller or that the expected chunks were created by that caller.

**Impact:** authenticated users can consume excessive temporary disk/CPU resources; a guessed/leaked upload UUID can cross account boundaries if an upload directory exists; malformed chunk metadata can create unexpected files or waste work. UUID unpredictability reduces casual discovery but is not an authorization model.

**Required fix:** persist upload sessions with owner ID, expiry, expected chunk count, aggregate byte count, and status; bind every chunk/finalize request to the authenticated owner; require integer indices within the declared range; enforce strict aggregate size, concurrent upload, per-user quota, and time limits; clean abandoned uploads on a scheduled job; reject duplicate/missing chunks and finalize atomically.

**Required tests:** cross-user finalize, invalid/fractional/negative/out-of-range chunk index, missing/duplicate chunk, aggregate-size overflow, abandoned upload cleanup, concurrent finalize, and disk quota exhaustion.

### P1 — ZIP import is memory-expanding and lacks archive limits

**Confirmed.** `artifacts/api-server/src/lib/import-stream.ts` reads the complete ZIP into memory (`readFile`) and passes it to `JSZip.loadAsync` (around lines 346–349), then expands a selected JSON entry into a full string and parses the entire JSON document. No maximum compressed size, uncompressed size, entry count, compression ratio, or selected JSON size is enforced in this path.

**Impact:** a crafted archive or very large export can exhaust memory and take down the API process. The upload is chunked on the network, but the server-side ZIP parse is not streaming and does not preserve that memory advantage.

**Required fix:** enforce strict limits before parsing; use a streaming archive parser where practical; cap entry count, selected JSON size, total expanded bytes, nesting/depth, conversation count, and individual message size; reject nested archives and unsupported entries. Apply per-user rate limits and cancellation.

**Required tests:** decompression bomb, excessive entry count, huge JSON, deeply nested JSON, malformed ZIP, and legitimate large export within documented limits.

### P1 — No repository ignore file or dependency lockfile in the source snapshot

**Confirmed.** No `.gitignore`, `.npmrc`, or package-manager lockfile was found in `legacy-source/`. The root package manifest contains no `pnpm-lock.yaml` despite the workspace requiring pnpm.

**Impact:** future local `.env` files, build output, uploaded data, and developer artifacts have no repository ignore policy. Dependency resolution is not pinned, so installs are not reproducible and dependency vulnerability scanning cannot be tied to the exact resolved tree.

**Required fix before the first source commit:** add a reviewed `.gitignore` covering environment files, keys/certificates, logs, databases, uploads, build output, caches, `node_modules`, and local state; add a sanitized `.env.example` with variable names and placeholders only; generate and review `pnpm-lock.yaml` using the intended pnpm version. Never commit real secrets or data exports.

### P1 — Root preinstall script deletes lockfiles before rejecting non-pnpm installs

**Confirmed.** `legacy-source/package.json` line 6 executes `rm -f package-lock.json yarn.lock` before checking the package-manager user agent.

**Impact:** running an install with npm or Yarn destructively removes their lockfiles before the script exits. This is unnecessary and surprising behavior; the guard should not delete user files.

**Required fix:** remove the deletion side effect. Keep a non-destructive package-manager guard or document pnpm as the supported package manager. Preserve all lockfiles until the intended pnpm lockfile is generated.

### P1 — Replit-specific runtime configuration remains in application source

**Confirmed.** API CORS allowlisting is built from `REPLIT_DOMAINS` and `REPLIT_DEV_DOMAIN` in `artifacts/api-server/src/app.ts` (around lines 58–80). The mobile dev script injects Replit environment variables. `field-crypto.ts` error text refers to the Replit Secrets vault, and email defaults include a Replit app URL.

**Impact:** the application is not provider/host independent yet; local or non-Replit deployment may have broken CORS, mobile startup, Clerk proxy assumptions, or incorrect callback links.

**Required fix:** replace platform-specific origins and URLs with explicit validated deployment configuration; document required variables; test local, staging, and production origins. Do not blindly delete dependency overrides or security-related package overrides while removing Replit references.

### P1 — Import and deletion regression coverage is insufficient

**Confirmed.** Only two API test files were found: field crypto and message API contract tests. No dedicated tests were found for MCP authorization/deleted-content behavior, import limits/ownership, deletion lifecycle, snapshot restore policy, or broad cross-user isolation.

**Impact:** critical privacy and data-lifecycle behavior is largely unprotected against regression.

**Required fix:** add the test matrix from this report before enabling real-user data or production rollout.

### P2 — Snapshot restore can reintroduce content deleted after snapshot creation

**Confirmed behavior from source.** Snapshot creation omits threads already soft-deleted at snapshot time. Restore, however, replays the snapshot's saved thread/message content as new threads; it does not consult a tombstone/deletion ledger to determine whether a particular thread was deleted after the snapshot was taken.

**Impact:** restoring an older snapshot can reintroduce conversations that the user deleted after that snapshot. This may be acceptable only if the product explicitly tells users that restore can undo deletion; otherwise it violates deletion expectations.

**Required fix:** define restore-vs-deletion semantics. Prefer durable deletion tombstones/version markers that survive snapshots and block resurrection of permanently deleted records. Require an explicit restore confirmation that explains any recoverable content.

**Required tests:** snapshot → delete thread → restore old snapshot; permanent delete → restore; account/history deletion → restore; cross-user snapshot ID.

### P2 — Development fallback secrets are predictable

**Confirmed.** `crypto-utils.ts` falls back to a hardcoded development default when `SESSION_SECRET` is unset. `app.ts` throws in production but only warns outside production. If a deployment is misclassified as development/test, OTP signing and related tokens can be predictable.

**Required fix:** require an explicit test-only mode for the fallback; fail startup for any deployable environment without a strong secret. Use timing-safe comparison for HMAC verification. Add tests for missing/default secrets and signature verification.

### P2 — Encryption key rotation and recovery are not implemented in this snapshot

**Confirmed limitation.** `field-crypto.ts` uses AES-256-GCM with an HKDF-derived per-user key and `ENCRYPTION_ROOT_SECRET`. The format is tagged `enc:v1`, but there is no demonstrated key-version registry, rotation/migration path, or recovery process. `decryptField()` returns non-prefixed values unchanged for migration compatibility.

**Impact:** losing or changing the root secret can make encrypted fields and snapshots unreadable. Legacy plaintext can remain readable alongside ciphertext unless migration completion is measured and enforced.

**Required fix:** define a documented key custody, backup, rotation, recovery, and versioned migration design before production data is stored. Track plaintext migration completion and fail closed where a field is expected to be encrypted.

### P3 — Test-only encryption secret is hardcoded in test configuration

**Observed.** `artifacts/api-server/vitest.config.ts` sets `ENCRYPTION_ROOT_SECRET` to a clearly labeled test-only constant. Secret-pattern scanning found this one assignment; no actual private-key block, AWS access key, GitHub token pattern, JWT-like credential, or environment file was found in the archive.

**Impact:** this appears to be a deterministic test fixture, not a production credential. It can still trigger generic secret scanners and must never be reused outside tests.

**Required fix:** keep it explicitly test-only (or generate a test fixture value), ensure test config cannot be loaded in production, and keep production secrets out of source control.

## Other reviewed areas

- **Authentication:** the shared `requireAuth` middleware resolves the Clerk user ID and rejects unauthenticated requests. This is a positive baseline, but route-by-route ownership coverage remains unverified.
- **MCP token handling:** bearer tokens are hashed for lookup with a plaintext compatibility fallback for unmigrated records. Remove the plaintext fallback after migration is complete; apply rate limits and audit token use.
- **Encryption:** AES-256-GCM with random 12-byte IVs and authentication tags is used for encrypted fields. This is a sound primitive choice; key lifecycle remains the blocker.
- **HTTP security:** Helmet is enabled and CORS uses an allowlist. The allowlist is currently Replit-centric and CSP includes `unsafe-inline`; revisit after host migration.
- **Logging:** request serializers omit query strings, which reduces accidental token leakage. Review every application log for plaintext prompts, API keys, import payloads, and sensitive metadata.
- **Deletion workflow:** 2FA/trusted-device checks, OTP hashing, waits, and audit events exist in code. End-to-end state transitions, cancellation, purge, email failure, and backup retention were not runtime-tested.

## Secret and artifact scan

- ZIP entries: 242 total (231 legacy source files plus field-kit documents).
- No `.env*`, private-key, certificate, database, SQLite, or obvious credential-named files found.
- Pattern scan found one test-only `ENCRYPTION_ROOT_SECRET` fixture in Vitest config.
- No private-key PEM header, AWS access-key pattern, GitHub token pattern, or JWT-like credential found.
- No `.gitignore` or dependency lockfile found.

This is a heuristic scan, not proof that the archive contains no secrets. Review before publication and run a dedicated secret scanner once the project has a clean Git baseline.

## Verification limits

- No `pnpm` executable or `node_modules` directory was present in the audit environment; Node.js was available.
- No lockfile was present, so an exact dependency tree could not be reconstructed.
- Build, typecheck, unit tests, E2E tests, dependency audit, migrations, live database checks, and runtime behavior were **not run**.
- No live API, GitHub deployment, external AI provider, or MCP client was tested.
- This was not a penetration test, formal threat model, or complete line-by-line review of every UI component.

## Recommended remediation order

1. Fix deleted-thread filtering in memory retrieval and all MCP read paths; add regression tests.
2. Harden import ownership, aggregate limits, cleanup, and ZIP parsing; add abuse-case tests.
3. Define snapshot restore/deletion semantics and implement durable deletion tombstones.
4. Add `.gitignore`, sanitized `.env.example`, and a reviewed pnpm lockfile; remove destructive preinstall behavior.
5. Replace Replit runtime configuration with explicit host/provider-neutral configuration.
6. Harden session-secret startup behavior and document encryption key custody/rotation/recovery.
7. Install from a clean environment, run typechecks/tests/builds, then dependency and secret scans.
8. Only then prepare the public repository's first source commit.

# Build order: from archive to Iznite

This order intentionally reduces risk. Check off each task only when you have evidence.

## Phase 0 — Establish a safe baseline

- [ ] Extract this kit to a working folder.
- [ ] Confirm the source tree contains the expected workspace files.
- [ ] Check Node and pnpm versions; use a supported, pinned version.
- [ ] Create a Git repository in the working copy.
- [ ] Commit the untouched baseline.
- [ ] Create a branch named `work/clean-bootstrap`.
- [ ] Scan for secrets and private data before any remote push.
- [ ] Record the exact commands and results in `WORK-LOG.md`.

**Done means:** you can identify the baseline commit and recover it without guesswork.

## Phase 1 — Make it independent of Replit

- [ ] Remove Replit plugins and conditional Vite configuration.
- [ ] Replace Replit-specific dev commands with ordinary local commands.
- [ ] Replace Replit-only CORS allowlists with explicit configured origins.
- [ ] Replace default Replit app URLs with required `APP_URL` configuration.
- [ ] Replace mobile Expo variables with documented local/dev/staging configuration.
- [ ] Remove Replit-only docs and stale references.
- [ ] Re-evaluate package catalog entries and overrides; don't blindly delete security overrides.
- [ ] Run a case-insensitive Replit reference scan until only intentional historical notes remain.

**Done means:** local development does not require a Replit account, hostname, injected variable, plugin, or secret store.

## Phase 2 — Reproducible install, build, and test

- [ ] Confirm package manager and exact pnpm version.
- [ ] Install from the lockfile in a clean environment.
- [ ] Run library typecheck.
- [ ] Run API typecheck.
- [ ] Run web typecheck and build.
- [ ] Run mobile typecheck.
- [ ] Run API unit tests.
- [ ] Run end-to-end tests where test infrastructure is available.
- [ ] Record missing external services separately from code failures.

**Done means:** a new machine can follow documented commands and get the same result.

## Phase 3 — Memory correctness before feature expansion

- [ ] Define one canonical definition of a deleted memory.
- [ ] Ensure deleted threads are excluded from pinned, recent, and semantic retrieval.
- [ ] Ensure deleted messages cannot be loaded into context.
- [ ] Ensure embeddings are deleted or excluded when source messages are deleted.
- [ ] Ensure snapshots cannot restore content the user has permanently deleted.
- [ ] Ensure profile and user ownership are checked on every retrieval path.
- [ ] Add regression tests for each deletion path.
- [ ] Verify restore/import cannot reintroduce deleted records unintentionally.

**Done means:** a deleted item cannot reappear through any retrieval, snapshot, restore, or MCP path unless the user explicitly restores it under a clearly defined policy.

## Phase 4 — Import pipeline reliability

- [ ] Document supported export formats and versions.
- [ ] Validate ZIP contents, paths, sizes, compression ratios, and file counts.
- [ ] Reject path traversal and unexpected file types.
- [ ] Add upload size and per-user rate limits.
- [ ] Parse incrementally; avoid loading a huge archive into memory.
- [ ] Use idempotent batches and stable import IDs.
- [ ] Track progress and resumable checkpoints.
- [ ] Make duplicate handling explicit.
- [ ] Make media import opt-in and default OFF.
- [ ] Add dry-run/preview and cancellation.
- [ ] Test partial failures and resume behavior.

**Done means:** a large import can be paused, retried, and resumed without silently duplicating or losing data.

## Phase 5 — Security and recovery

- [ ] Threat-model users, devices, admins, AI providers, and connected apps.
- [ ] Define key rotation and lost-key recovery before storing valuable data.
- [ ] Ensure secrets never appear in logs or client bundles.
- [ ] Review MCP authentication, token storage, scopes, and revocation.
- [ ] Review trusted-device enrollment and revocation.
- [ ] Review deletion confirmation, cancellation, delay, and final purge.
- [ ] Review snapshot access, encryption, expiry, and restore authorization.
- [ ] Add audit events for sensitive reads/writes/deletes.
- [ ] Test cross-user and cross-profile isolation.

**Done means:** security behavior is documented and supported by automated tests, not just comments.

## Phase 6 — Iznite identity and provider independence

- [ ] Define the core memory data model independently of any AI provider.
- [ ] Separate memory storage from provider-specific prompt formatting.
- [ ] Define stable interfaces for chat, embeddings, reranking, and MCP.
- [ ] Keep provider API keys encrypted server-side.
- [ ] Define provider capability metadata and fallback behavior.
- [ ] Add a provider adapter contract test suite.
- [ ] Decide how AI identity/persona records differ from user memories.
- [ ] Define user-controlled memory inspection, correction, export, and deletion.

**Done means:** changing the AI provider does not require changing the underlying memory records.

## Phase 7 — Public product and trusted developer mode

- [ ] Define public-user permission boundaries.
- [ ] Define the trusted/developer mode separately; never make it a hidden global bypass.
- [ ] Require explicit, revocable grants for app/code/device actions.
- [ ] Scope every connector to specific resources and operations.
- [ ] Add visible audit logs and emergency revoke.
- [ ] Keep write access disabled by default.
- [ ] Test that public users cannot inherit developer-only permissions.

**Done means:** privilege separation is enforced by backend authorization, not just different screens.

## Phase 8 — Product polish and release

- [ ] Apply Iznite charcoal/cyberpunk design system.
- [ ] Use pink + turquoise and purple + gold as intentional palettes; reserve red for errors.
- [ ] Review accessibility, responsive layouts, and offline/error states.
- [ ] Add backups and tested restore procedures.
- [ ] Add monitoring, privacy-safe logs, and alerting.
- [ ] Publish privacy/data retention/security documentation.
- [ ] Set up staging separate from production.
- [ ] Complete release checklist before inviting real users.

## Mandatory audit gates before first public source push

- [ ] Fix soft-deleted thread filtering in internal pinned, semantic, recent, and snippet retrieval.
- [ ] Fix soft-deleted thread filtering in every MCP read tool, including direct conversation, summary, and pinned listing.
- [ ] Add regression tests proving deleted content cannot enter AI context or MCP responses.
- [ ] Bind import upload sessions to authenticated user IDs; add aggregate byte, concurrency, chunk-count, and expiry limits.
- [ ] Harden ZIP parsing with compressed/expanded-size, entry-count, JSON-size, and parsing-depth limits; test archive abuse cases.
- [ ] Define and test whether restoring snapshots can resurrect deleted conversations; implement deletion tombstones if required by the product contract.
- [ ] Add `.gitignore` and sanitized `.env.example`; verify no user data, secrets, build artifacts, or local state are staged.
- [ ] Remove the destructive `rm -f package-lock.json yarn.lock` preinstall behavior.
- [ ] Generate and review `pnpm-lock.yaml` with the intended pnpm version.
- [ ] Replace Replit-specific runtime configuration and URLs with explicit deployment configuration.
- [ ] Require strong session secrets in all deployable environments and document encryption-key backup/rotation/recovery.
- [ ] Run clean install, typechecks, API unit tests, E2E tests, dependency audit, and dedicated secret scan; record actual results.

**Public push gate:** the repository may remain public by owner choice, but do not upload the source snapshot as though it has passed security review. The full static audit is a findings report, not a certification; each P0/P1 item must be fixed or explicitly accepted with documented risk before the first source commit.

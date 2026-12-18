# Current expanded audit

See [`DEEP-AUDIT-2026-12-15.md`](DEEP-AUDIT-2026-12-15.md) for the full 2026-12-15 static audit, confirmed P0/P1 findings, exact source locations, test cases, secret-scan results, and verification limits. The original first-pass notes below are retained as historical context; where they differ, the expanded audit is the current source of truth.

**Current release gate:** do not put real user data or make a production release until P0 deleted-memory/MCP retrieval issues and P1 import/resource/repository-hygiene issues are fixed and tested.

---

# Security review: first-pass findings

**Scope:** static inspection of the supplied source archive only. No live database, deployed service, dependency install, build, penetration test, or full route-by-route authorization audit was performed.

## Priority 0 — Verify before real user data

### 1. Deleted threads may still be eligible for memory retrieval

**Observed locations**
- `lib/db/src/schema/threads.ts` includes nullable `deletedAt`.
- `artifacts/api-server/src/lib/memory.ts` builds the pinned/retrieval base condition using user, profile, archived status, and current thread exclusion.
- The visible pinned query does not include `isNull(threadsTable.deletedAt)`.
- The visible semantic SQL filters `user_id`, `profile_id`, `archived`, and current thread, but does not visibly filter `deleted_at`.

**Why it matters:** a soft-deleted thread may remain eligible to be injected into AI context through pinned or semantic retrieval. Confirm all paths, including recent-thread retrieval, and add regression tests.

**Action:** include the canonical active/not-deleted predicate in every retrieval query. Also ensure messages/embeddings belonging to deleted content cannot be retrieved independently.

### 2. Embedding lifecycle must match message/thread deletion

The embeddings table is created via raw SQL, not a Drizzle table definition. Its comments describe cascading foreign keys to messages and threads, but verify the live migration/schema actually has those constraints. Ensure embedding search joins to a non-deleted thread and only indexes eligible messages.

### 3. Snapshot/restore and deletion interaction

Snapshots store serialized data. Confirm:
- snapshot contents are encrypted at rest (or document compensating controls);
- only the owner can list/read/restore;
- permanently deleted records are not resurrected by restore;
- expiry and purge jobs work across restarts;
- restore does not bypass profile ownership or deletion rules.

### 4. Key management and encryption

`field-crypto.ts` derives a per-user AES-256-GCM key from `ENCRYPTION_ROOT_SECRET` using HKDF. This is a useful baseline, but:
- key rotation/versioning is not demonstrated by this file;
- legacy plaintext is returned unchanged by `decryptField`;
- ciphertext integrity failures throw, which must be handled safely;
- the root key must never be exposed to clients or logs;
- backup/recovery must preserve the key securely.

Do not change the key or encryption format until a migration plan and restore test exist.

## Priority 1 — Validate authorization boundaries

- Every database query that reads or mutates a user's records must scope by authenticated user ID.
- MCP must enforce user identity and tool permissions on every request, not trust IDs supplied by the caller.
- Profile IDs must be verified as belonging to the authenticated user.
- Device trust must be revocable and resistant to token replay.
- Deletion actions must require the expected trusted-device/MFA/confirmation conditions.
- Snapshot and import endpoints must enforce ownership and quotas.
- Do not assume UI hiding is an authorization boundary.

## Priority 1 — Import attack surface

Review `routes/import.ts` and `lib/import-stream.ts` for:
- ZIP path traversal;
- decompression bombs and extreme compression ratios;
- excessive entry counts;
- oversized JSON/message fields;
- MIME/type spoofing;
- memory exhaustion from buffering;
- malicious nested archives;
- duplicate/replay imports;
- concurrent imports for the same account;
- progress streams that leak another user's status.

Use streaming, hard limits, per-user rate limits, and idempotent checkpoints.

## Priority 1 — Deletion semantics

The route code defines:
- thread/date-range wait: 24 hours;
- history/account wait: 14 days;
- soft-delete purge after 30+ days (background job in `app.ts`).

These are observed code values, not proof the complete deletion lifecycle works. Verify cancellation, confirmation, email delivery, final purge, related embeddings, snapshots, exports, and backups. Publish plain-language retention rules only after tests confirm them.

## Required regression test matrix

| Scenario | Expected result |
|---|---|
| User A requests User B thread | Denied; no data returned |
| User A supplies User B profile ID | Denied |
| Deleted thread is pinned | Never injected into AI context |
| Deleted thread matches semantic query | Never injected |
| Deleted message has an embedding | Never returned |
| Deleted history exists in an old snapshot | Restore follows explicit deletion policy; no silent resurrection |
| MCP token revoked | All MCP requests using it fail |
| MCP caller changes thread/profile IDs | Ownership still enforced |
| Import ZIP contains `../` path | Rejected |
| Import exceeds configured size/count | Rejected before resource exhaustion |
| Import interrupted mid-batch | Safe resume; no silent duplicates |
| Encryption key missing in production | Startup fails safely |
| Ciphertext altered | Decryption fails closed; plaintext is not returned |

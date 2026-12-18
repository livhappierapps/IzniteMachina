# Audit facts from the supplied archive

This is a concise inventory of things directly observed while assembling the kit.

- The Field Kit ZIP contains 242 entries: 231 legacy source files plus field-kit documentation. The `legacy-source/` tree contains 231 files.
- The workspace is pnpm-based and TypeScript.
- The repo contains an Express API, React/Vite web client, Expo/React Native mobile client, mockup sandbox, and shared libraries.
- Backend route modules include health, stats, MCP, deletion requests, webhooks, settings, profiles, threads, import, security, and messages.
- The database schema includes profiles, threads, messages, settings, embeddings, deletion requests, user keyphrases, trusted devices, snapshots, and audit events.
- The API package includes a Vitest test script. Two API unit test files were found: `field-crypto.test.ts` and `messages-api.test.ts`.
- Web end-to-end Playwright tests exist for security devices and snapshots.
- No `.env*` or environment example file was found in the legacy source scan. No `.gitignore`, `.npmrc`, or pnpm/package-manager lockfile was found either.
- `replit.md` claims prior typecheck, unit-test, and E2E results from July 7, 2026. Those are historical claims in a project note and were not independently re-run here.
- Root `package.json` has a `preinstall` guard that rejects package managers other than pnpm.
- `pnpm-workspace.yaml` includes Replit plugin catalog entries and an explicit release-age exclusion for `@replit/*`.
- The source includes an AES-256-GCM field encryption module using HKDF-derived per-user keys and the `ENCRYPTION_ROOT_SECRET` environment variable.
- The source includes MCP routes and a deletion request workflow.
- Confirmed: the internal pinned/recent/semantic memory retrieval base does not consistently filter soft-deleted threads, and the snippet loader does not recheck thread deletion. See `DEEP-AUDIT-2026-12-15.md` (P0).
- Confirmed: MCP `get_conversation`, `get_memory_summary`, and `get_pinned_memories` do not consistently exclude soft-deleted threads. See the deep audit (P0).
- Confirmed: import upload sessions are not bound to an owner in persistent state and lack aggregate quotas; ZIP parsing reads the whole archive into memory without defensive expanded-size/entry limits. See the deep audit (P1).
- The root `preinstall` script deletes npm/Yarn lockfiles before rejecting those package managers.
- The legacy source has no `.gitignore` or dependency lockfile, so public-repository hygiene and reproducibility work is required before the first source commit.

## Additional static audit observations

- The test configuration contains one deterministic, explicitly test-only encryption root secret. Heuristic scans found no private-key PEM block, AWS access-key pattern, GitHub token pattern, JWT-like credential, or credential-named file. This is not a guarantee that the archive is secret-free.
- Replit-specific CORS, mobile startup variables, secret-vault wording, and default app URL remain in application source.
- Only two API test files were found; no dedicated MCP, import abuse, deletion lifecycle, snapshot restore, or broad tenant-isolation test suites were found.
- Node.js was available, but pnpm and `node_modules` were not; no install, build, typecheck, test, E2E, dependency audit, migration, or live runtime verification was performed.

## Not verified

- Current GitHub repository contents/state.
- Whether the archived dependency lockfile matches current package manifests.
- Whether dependencies install successfully today.
- Whether builds/typechecks/tests pass today.
- Whether the live database schema matches comments in source.
- Whether all routes enforce ownership correctly.
- Whether encryption keys are backed up or recoverable.
- Whether the prior Replit deployment is still active.

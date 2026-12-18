# Replit exit plan

## Audit result

A source scan of the supplied archive found **37 Replit-related line matches** across the project. This is not a full dependency/security audit, but it is enough to show that the archive is still coupled to Replit.

## Known locations

| File | Observed coupling | Recommended action |
|---|---|---|
| `pnpm-workspace.yaml` | Three `@replit/*` package catalog entries and a Replit-specific release-age exclusion | Remove unused packages after Vite config cleanup; review all overrides/exclusions rather than deleting blindly |
| `artifacts/happier-ai-vault/package.json` | Replit Vite plugins | Remove after config imports are removed |
| `artifacts/happier-ai-vault/vite.config.ts` | Runtime error modal, Cartographer, dev banner, `REPL_ID` conditional | Replace with ordinary Vite + React config |
| `artifacts/mockup-sandbox/package.json` | Replit Vite plugins | Remove if mockup sandbox is retained; otherwise remove package from workspace |
| `artifacts/mockup-sandbox/vite.config.ts` | Replit plugin imports and `REPL_ID` conditional | Same cleanup as web Vite config |
| `artifacts/memory-machine-mobile/package.json` | Dev script depends on `REPLIT_EXPO_DEV_DOMAIN`, `REPLIT_DEV_DOMAIN`, `REPL_ID`, `$PORT` | Create local Expo script and explicit `EXPO_PUBLIC_API_URL` / Clerk config |
| `artifacts/api-server/src/app.ts` | CORS allowlist only accepts Replit domains plus localhost | Replace with a required `APP_ALLOWED_ORIGINS` config; fail closed in production |
| `artifacts/api-server/src/lib/email.ts` | Default app URL points to an old Replit app domain | Require `APP_URL`; do not silently fall back in production |
| `artifacts/api-server/src/lib/field-crypto.ts` | Error message directs operator to Replit Secrets | Replace with generic secret-manager/environment guidance |
| `artifacts/api-server/src/middlewares/clerkProxyMiddleware.ts` | Comments mention Replit deployment | Update docs/comments; inspect behavior for any hidden host assumptions |
| `artifacts/memory-machine-mobile/app/(tabs)/settings.tsx` | Fallback domain is an old Replit app domain | Replace with configured API/base URL; avoid embedding production domain in code |
| `artifacts/happier-ai-vault/src/components/ui/button.tsx` | Historical `@replit` comments only | Remove stale comments if desired; no runtime coupling shown |
| `scripts/ENCRYPTION_MIGRATION_LOG.md` | Says database was Replit-managed | Preserve as historical record, but add current migration status; never treat this as current infrastructure truth |
| `replit.md` | Replit-specific project documentation, URLs, environment secrets, workflows, claims of old test status | Replace with current `README.md` and `docs/`; archive only if historical documentation is useful |

## Important caution: CORS

Do not solve the CORS issue by allowing every origin (`*`). The current code uses credentials. Use a configured allowlist, for example:
- local development web origin
- staging web origin
- production web origin

The server should reject unknown origins. Mobile/native requests may not send a browser Origin header; preserve deliberate handling for requests without Origin while relying on authentication and authorization.

## Important caution: encryption secret

The current field encryption code requires `ENCRYPTION_ROOT_SECRET`. Do not rotate or replace it casually: existing ciphertext may become unreadable if the old key is lost. Before changing the key, design and test a key versioning/rotation migration and secure backup process.

## Suggested environment variables (proposal)

- `NODE_ENV`
- `APP_URL`
- `APP_ALLOWED_ORIGINS` (comma-separated exact origins)
- `DATABASE_URL`
- `SESSION_SECRET`
- `ENCRYPTION_ROOT_SECRET`
- `CLERK_PUBLISHABLE_KEY`
- `CLERK_SECRET_KEY`
- provider API keys only if centrally managed; prefer encrypted per-profile storage where intended
- `RESEND_API_KEY` or chosen email provider credentials
- `EXPO_PUBLIC_API_URL` for mobile client configuration

Use a `.env.example` with blank placeholders only. Never commit `.env`.

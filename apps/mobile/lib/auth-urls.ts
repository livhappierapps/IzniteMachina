/**
 * SSO redirect used by Clerk's `useSSO` (the hook's default path is
 * `sso-callback`). The scheme comes from `expo.scheme` in app.json, not
 * the bundle ID.
 *
 * In a standalone / EAS device build this resolves to SSO_REDIRECT_URL.
 * Expo Go uses an `exp://…/--/sso-callback` URL instead; device builds
 * are the supported path.
 */
export const APP_SCHEME = "thememorymachine";
export const SSO_CALLBACK_PATH = "sso-callback";

/** Exact URI to allowlist in Clerk → Native applications → Allowlist for mobile SSO redirect. */
export const SSO_REDIRECT_URL = `${APP_SCHEME}://${SSO_CALLBACK_PATH}`;

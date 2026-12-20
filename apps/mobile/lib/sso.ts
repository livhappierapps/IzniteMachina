import * as AuthSession from "expo-auth-session";
import { APP_SCHEME, SSO_CALLBACK_PATH, SSO_REDIRECT_URL } from "./auth-urls";

/** Redirect URI passed to `startSSOFlow`. Device builds equal SSO_REDIRECT_URL. */
export function getSsoRedirectUrl(): string {
  return AuthSession.makeRedirectUri({ path: SSO_CALLBACK_PATH, scheme: APP_SCHEME });
}

export { APP_SCHEME, SSO_CALLBACK_PATH, SSO_REDIRECT_URL };

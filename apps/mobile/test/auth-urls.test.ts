import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { APP_SCHEME, SSO_CALLBACK_PATH, SSO_REDIRECT_URL } from "../lib/auth-urls.ts";

describe("Clerk SSO redirect", () => {
  it("matches the scheme in app.json and Clerk useSSO's default path", () => {
    assert.equal(APP_SCHEME, "thememorymachine");
    assert.equal(SSO_CALLBACK_PATH, "sso-callback");
    assert.equal(SSO_REDIRECT_URL, "thememorymachine://sso-callback");
    // A leading slash would produce a triple-slash URI in Linking.createURL
    // (`thememorymachine:///sso-callback`), which is not what Clerk allowlists.
    assert.equal(SSO_CALLBACK_PATH.startsWith("/"), false);
  });
});

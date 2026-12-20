import { useSignInWithApple, useSSO } from "@clerk/clerk-expo";
import type { StartSSOFlowParams, StartSSOFlowReturnType } from "@clerk/clerk-expo";
import * as AppleAuthentication from "expo-apple-authentication";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { Image, Platform, Text, View } from "react-native";
import { GhostButton, HotButton, NeonRule, styles } from "@/components/ui";
import { getSsoRedirectUrl } from "@/lib/sso";

WebBrowser.maybeCompleteAuthSession();

type Strategy = Extract<StartSSOFlowParams["strategy"], "oauth_apple" | "oauth_google">;

function isCanceled(err: unknown, authType?: string): boolean {
  if (authType === "cancel" || authType === "dismiss") return true;
  const code = (err as { code?: string } | null)?.code;
  return code === "ERR_REQUEST_CANCELED" || code === "ERR_CANCELED";
}

export default function SignIn() {
  const { startAppleAuthenticationFlow } = useSignInWithApple();
  const { startSSOFlow } = useSSO();
  const [busy, setBusy] = useState<Strategy | "native_apple" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nativeApple, setNativeApple] = useState(false);

  useEffect(() => {
    if (Platform.OS === "ios") void AppleAuthentication.isAvailableAsync().then(setNativeApple);
    if (Platform.OS !== "web") void WebBrowser.warmUpAsync();
    return () => {
      if (Platform.OS !== "web") void WebBrowser.coolDownAsync();
    };
  }, []);

  const finish = async (res: Pick<StartSSOFlowReturnType, "createdSessionId" | "setActive">) => {
    if (res.createdSessionId && res.setActive) {
      await res.setActive({ session: res.createdSessionId });
      router.replace("/(app)");
    }
  };

  const signInNativeApple = async () => {
    setBusy("native_apple");
    setError(null);
    try {
      const res = await startAppleAuthenticationFlow();
      await finish(res);
    } catch (e) {
      if (!isCanceled(e)) setError("Sign in didn't finish. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const signInSso = async (strategy: Strategy) => {
    setBusy(strategy);
    setError(null);
    try {
      // redirectUrl is what Clerk allowlists. Device builds: thememorymachine://sso-callback
      const res = await startSSOFlow({ strategy, redirectUrl: getSsoRedirectUrl() });
      const authType = (res as { authSessionResult?: { type?: string } }).authSessionResult?.type;
      if (isCanceled(null, authType)) return;
      await finish(res);
    } catch (e) {
      if (!isCanceled(e)) setError("Sign in didn't finish. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={[styles.screen, { justifyContent: "center", gap: 16 }]}>
      <Image
        source={require("../assets/images/icon.png")}
        style={{ width: 132, height: 132, borderRadius: 30, alignSelf: "center" }}
        accessibilityIgnoresInvertColors
      />
      <Text style={[styles.h1, { textAlign: "center" }]}>The Memory Machine</Text>
      <NeonRule />
      <Text style={[styles.muted, { textAlign: "center" }]}>Everything you want to remember, in one place.</Text>
      {nativeApple ? (
        <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
          buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
          cornerRadius={14}
          style={{ height: 52, opacity: busy ? 0.6 : 1 }}
          onPress={() => {
            if (!busy) void signInNativeApple();
          }}
        />
      ) : (
        <HotButton
          label="Sign in with Apple"
          onPress={() => void signInSso("oauth_apple")}
          busy={busy === "oauth_apple"}
          disabled={!!busy}
        />
      )}
      <GhostButton
        label="Continue with Google"
        onPress={() => void signInSso("oauth_google")}
        busy={busy === "oauth_google"}
        disabled={!!busy}
      />
      {error ? <Text style={[styles.error, { textAlign: "center" }]}>{error}</Text> : null}
    </View>
  );
}

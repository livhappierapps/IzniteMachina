import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { styles } from "@/components/ui";
import { theme } from "@iznite-machina/theme";

/**
 * Fallback if the OS delivers the SSO redirect as a cold start instead of
 * handing it to the in-app AuthSession browser. The session itself is
 * completed in `startSSOFlow`.
 */
export default function SsoCallback() {
  useEffect(() => {
    WebBrowser.maybeCompleteAuthSession();
    router.replace("/");
  }, []);
  return (
    <View style={[styles.screen, { justifyContent: "center", alignItems: "center" }]}>
      <ActivityIndicator color={theme.primary} />
    </View>
  );
}

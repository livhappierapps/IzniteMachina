import { ClerkLoaded, ClerkProvider } from "@clerk/clerk-expo";
import { tokenCache } from "@clerk/clerk-expo/token-cache";
import { theme } from "@iznite-machina/theme";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { Text, View } from "react-native";
import { NeonRule, styles } from "@/components/ui";
import { authConfigured, config } from "@/lib/config";

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);

  if (!authConfigured) return <SetupNeeded />;

  return (
    <ClerkProvider publishableKey={config.clerkPublishableKey} tokenCache={tokenCache}>
      <ClerkLoaded>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: theme.background },
            headerTintColor: theme.primary,
            headerTitleStyle: { color: theme.text },
            contentStyle: { backgroundColor: theme.background },
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
          <Stack.Screen name="sso-callback" options={{ headerShown: false }} />
          <Stack.Screen name="(app)" options={{ headerShown: false }} />
        </Stack>
      </ClerkLoaded>
    </ClerkProvider>
  );
}

/** Shown when the build has no Clerk key, so a misconfigured build fails visibly, not silently. */
function SetupNeeded() {
  return (
    <View style={[styles.screen, { justifyContent: "center" }]}>
      <StatusBar style="light" />
      <Text style={styles.h1}>The Memory Machine</Text>
      <NeonRule />
      <Text style={styles.body}>This build has no sign-in key yet.</Text>
      <Text style={[styles.muted, { marginTop: 8 }]}>
        Set EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY (and EXPO_PUBLIC_API_URL) for this build profile, then rebuild.
      </Text>
    </View>
  );
}

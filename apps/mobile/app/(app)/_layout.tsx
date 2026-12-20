import { useAuth } from "@clerk/clerk-expo";
import { theme } from "@iznite-machina/theme";
import { Redirect, Stack } from "expo-router";

export default function AppLayout() {
  const { isSignedIn } = useAuth();
  if (!isSignedIn) return <Redirect href="/sign-in" />;
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: theme.background },
        headerTintColor: theme.primary,
        headerTitleStyle: { color: theme.text },
        contentStyle: { backgroundColor: theme.background },
      }}
    >
      <Stack.Screen name="index" options={{ title: "Vault" }} />
      <Stack.Screen name="import" options={{ title: "Import a zip" }} />
      <Stack.Screen name="settings" options={{ title: "Settings" }} />
      <Stack.Screen name="memory/[id]" options={{ title: "Memory" }} />
    </Stack>
  );
}

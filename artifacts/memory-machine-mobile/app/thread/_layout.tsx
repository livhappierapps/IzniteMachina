import { useAuth } from "@clerk/expo";
import { Redirect, Stack } from "expo-router";

export default function ThreadStackLayout() {
  const { isLoaded, isSignedIn } = useAuth();
  // Same guard as the tabs: a link can open a thread while signed out.
  if (!isLoaded) return null;
  if (!isSignedIn) return <Redirect href="/sign-in" />;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="[id]" options={{ headerShown: false }} />
    </Stack>
  );
}

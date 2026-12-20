import { useAuth, useUser } from "@clerk/clerk-expo";
import Constants from "expo-constants";
import { router } from "expo-router";
import { Text, View } from "react-native";
import { Card, GhostButton, NeonRule, styles } from "@/components/ui";
import { config } from "@/lib/config";

export default function Settings() {
  const { signOut } = useAuth();
  const { user } = useUser();
  return (
    <View style={[styles.screen, { gap: 14 }]}>
      <Card>
        <Text style={styles.h2}>{user?.primaryEmailAddress?.emailAddress ?? "Signed in"}</Text>
        <NeonRule />
        <Text style={styles.muted}>Version {Constants.expoConfig?.version}</Text>
        <Text style={styles.muted}>Server {config.apiUrl || "not set"}</Text>
      </Card>
      <GhostButton
        label="Sign out"
        onPress={async () => {
          await signOut();
          router.replace("/sign-in");
        }}
      />
    </View>
  );
}

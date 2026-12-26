import { Feather } from "@expo/vector-icons";
import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";

import { useColors } from "@/hooks/useColors";
import { openLink } from "@/utils/actions";

const PINK = "#ff2d9b";
const TURQUOISE = "#1ad4be";
const PURPLE = "#a855f7";
const GOLD = "#ffc94d";

// Locked color pairs: pink with turquoise, purple with gold.
const APPS = [
  {
    name: "Middlemain",
    description: "AI dev bridge: terminal, debugging and many AI providers in one place.",
    url: "https://livhappierapps-static.onrender.com/apps/middlemain",
    border: PINK,
    text: TURQUOISE,
  },
  {
    name: "Iznite Sensory",
    description: "Eyes and ears for your AI. Formerly AIs & Ears.",
    url: "https://livhappierapps-static.onrender.com/apps/aisandears",
    border: PURPLE,
    text: GOLD,
  },
] as const;

export function MoreAppsCard() {
  const colors = useColors();
  return (
    <View style={styles.card}>
      <Text style={[styles.title, { color: colors.mutedForeground }]}>MORE FROM LIVHAPPIER APPS</Text>
      {APPS.map((app) => (
        <TouchableOpacity
          key={app.name}
          style={[styles.row, { backgroundColor: colors.card, borderColor: app.border }]}
          onPress={() => openLink(app.url)}
          activeOpacity={0.7}
          accessibilityRole="link"
          accessibilityLabel={`${app.name}. ${app.description}`}
        >
          <View style={styles.copy}>
            <Text style={[styles.name, { color: app.text }]}>{app.name}</Text>
            <Text style={[styles.description, { color: colors.foreground }]}>{app.description}</Text>
          </View>
          <Feather name="external-link" size={14} color={app.text} />
        </TouchableOpacity>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 8, marginTop: 4 },
  title: { fontSize: 11, fontFamily: "Inter_600SemiBold", letterSpacing: 1 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: 1,
    borderRadius: 8,
    padding: 14,
  },
  copy: { flex: 1, gap: 4 },
  name: { fontSize: 15, fontFamily: "Inter_600SemiBold" },
  description: { fontSize: 13, fontFamily: "Inter_400Regular" },
});

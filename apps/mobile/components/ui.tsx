import { theme } from "@iznite-machina/theme";
import { LinearGradient } from "expo-linear-gradient";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";

/** Hot button: pink fill always carries a turquoise edge (locked pair). */
export function HotButton(props: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  const { fill, edge, text } = theme.buttonHot;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      disabled={props.disabled || props.busy}
      style={({ pressed }) => [
        styles.btn,
        { backgroundColor: fill, borderColor: edge, opacity: props.disabled ? 0.5 : pressed ? 0.85 : 1, shadowColor: edge },
      ]}
    >
      {props.busy ? <ActivityIndicator color={text} /> : <Text style={[styles.btnText, { color: text }]}>{props.label}</Text>}
    </Pressable>
  );
}

/** Quiet button: turquoise outline. */
export function GhostButton(props: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      disabled={props.disabled || props.busy}
      style={({ pressed }) => [styles.btn, styles.ghost, { opacity: props.disabled ? 0.5 : pressed ? 0.85 : 1 }]}
    >
      {props.busy ? <ActivityIndicator color={theme.primary} /> : <Text style={[styles.btnText, { color: theme.primary }]}>{props.label}</Text>}
    </Pressable>
  );
}

/** Purple chip always uses gold for its edge and text (locked pair). */
export function RoyalChip({ label }: { label: string }) {
  const { fill, edge, text } = theme.chipRoyal;
  return (
    <View style={[styles.chip, { backgroundColor: fill + "33", borderColor: edge }]}>
      <Text style={[styles.chipText, { color: text }]}>{label}</Text>
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

/** Pink -> turquoise hairline used under headings. */
export function NeonRule() {
  return <LinearGradient colors={[...theme.hero]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.rule} />;
}

export function Screen({ children }: { children: ReactNode }) {
  return <View style={styles.screen}>{children}</View>;
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.background, padding: theme.space(5) },
  h1: { color: theme.text, fontSize: 30, fontWeight: "800", letterSpacing: 0.5 },
  h2: { color: theme.text, fontSize: 20, fontWeight: "700" },
  body: { color: theme.text, fontSize: 16, lineHeight: 23 },
  muted: { color: theme.textMuted, fontSize: 14, lineHeight: 20 },
  accent: { color: theme.accent, fontWeight: "700" },
  error: { color: theme.danger, fontSize: 14 },
  btn: {
    minHeight: 52,
    borderRadius: theme.radius.md,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: theme.space(5),
    shadowOpacity: 0.7,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
  },
  ghost: { borderColor: theme.primary, backgroundColor: "transparent" },
  btnText: { fontSize: 17, fontWeight: "800", letterSpacing: 0.4 },
  chip: { alignSelf: "flex-start", borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  chipText: { fontSize: 12, fontWeight: "700", textTransform: "uppercase", letterSpacing: 0.6 },
  card: {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: theme.radius.lg,
    padding: theme.space(4),
    gap: theme.space(2),
  },
  rule: { height: 2, borderRadius: 1, marginVertical: theme.space(3) },
  input: {
    backgroundColor: theme.surface,
    color: theme.text,
    borderColor: theme.primary,
    borderWidth: 1,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.space(4),
    minHeight: 48,
    fontSize: 16,
  },
});

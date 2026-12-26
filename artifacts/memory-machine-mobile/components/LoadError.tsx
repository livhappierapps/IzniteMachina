import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";

import { useColors } from "@/hooks/useColors";

/** Inline "this didn't load" message with a retry button. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const colors = useColors();
  return (
    <View style={styles.wrap} accessibilityLiveRegion="polite">
      <Text style={[styles.message, { color: colors.destructive }]}>{message}</Text>
      <TouchableOpacity
        style={[styles.retry, { borderColor: colors.primary }]}
        onPress={onRetry}
        accessibilityRole="button"
        activeOpacity={0.7}
      >
        <Text style={[styles.retryText, { color: colors.primary }]}>Try again</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", gap: 10, padding: 12 },
  message: { fontSize: 13, fontFamily: "Inter_400Regular", textAlign: "center" },
  retry: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  retryText: { fontSize: 13, fontFamily: "Inter_500Medium" },
});

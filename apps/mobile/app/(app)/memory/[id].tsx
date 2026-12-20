import type { Memory } from "@iznite-machina/api-client";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, Text } from "react-native";
import { NeonRule, RoyalChip, styles } from "@/components/ui";
import { useApi } from "@/lib/api";

export default function MemoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const [m, setM] = useState<Memory | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (id) api.getMemory(id).then(setM, () => setError(true));
  }, [api, id]);

  if (error) return <Text style={[styles.error, { padding: 20 }]}>Couldn't open this memory.</Text>;
  if (!m) return <ActivityIndicator style={{ marginTop: 40 }} />;
  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 8 }}>
      <Stack.Screen options={{ title: m.title }} />
      <RoyalChip label={m.kind} />
      <Text style={styles.h1}>{m.title}</Text>
      {m.occurredAt ? <Text style={styles.muted}>{new Date(m.occurredAt).toLocaleString()}</Text> : null}
      <NeonRule />
      <Text style={styles.body} selectable>
        {m.body ?? `Stored file: ${m.sourcePath ?? "unknown"} (${m.mimeType ?? "file"})`}
      </Text>
    </ScrollView>
  );
}

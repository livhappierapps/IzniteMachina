import type { Memory } from "@iznite-machina/api-client";
import { theme } from "@iznite-machina/theme";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, Text, TextInput, View } from "react-native";
import { Card, GhostButton, HotButton, RoyalChip, styles } from "@/components/ui";
import { useApi } from "@/lib/api";
import { apiConfigured } from "@/lib/config";

export default function Vault() {
  const api = useApi();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Memory[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (search = q) => {
      if (!apiConfigured) return setError("No server address in this build (EXPO_PUBLIC_API_URL).");
      setLoading(true);
      setError(null);
      try {
        setItems((await api.listMemories({ search: search || undefined, limit: 100 })).items);
      } catch {
        setError("Couldn't reach your vault. Pull to retry.");
      } finally {
        setLoading(false);
      }
    },
    [api, q],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <View style={[styles.screen, { paddingTop: 12 }]}>
      <TextInput
        style={styles.input}
        placeholder="Search your memories"
        placeholderTextColor={theme.textMuted}
        value={q}
        onChangeText={setQ}
        onSubmitEditing={() => void load(q)}
        returnKeyType="search"
        autoCapitalize="none"
      />
      <View style={{ flexDirection: "row", gap: 10, marginVertical: 12 }}>
        <View style={{ flex: 1 }}>
          <HotButton label="Import zip" onPress={() => router.push("/(app)/import")} />
        </View>
        <View style={{ flex: 1 }}>
          <GhostButton label="Settings" onPress={() => router.push("/(app)/settings")} />
        </View>
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <FlatList
        data={items}
        keyExtractor={(m) => m.id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={theme.primary} />}
        contentContainerStyle={{ gap: 10, paddingBottom: 40 }}
        ListEmptyComponent={
          loading ? null : (
            <Text style={[styles.muted, { textAlign: "center", marginTop: 40 }]}>
              {q ? "Nothing matches that yet." : "Your vault is empty. Import a zip to get started."}
            </Text>
          )
        }
        renderItem={({ item }) => (
          <Link href={{ pathname: "/(app)/memory/[id]", params: { id: item.id } }} asChild>
            <Pressable>
              <Card>
                <RoyalChip label={item.kind} />
                <Text style={styles.h2} numberOfLines={2}>
                  {item.title}
                </Text>
                {item.body ? (
                  <Text style={styles.muted} numberOfLines={3}>
                    {item.body}
                  </Text>
                ) : null}
              </Card>
            </Pressable>
          </Link>
        )}
      />
    </View>
  );
}

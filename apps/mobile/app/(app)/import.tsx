import type { ImportJob } from "@iznite-machina/api-client";
import { theme } from "@iznite-machina/theme";
import * as DocumentPicker from "expo-document-picker";
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { Card, HotButton, NeonRule, styles } from "@/components/ui";
import { useApi } from "@/lib/api";
import { uploadZip } from "@/lib/upload";

export default function ImportScreen() {
  const api = useApi();
  const [progress, setProgress] = useState<{ r: number; t: number } | null>(null);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (poll.current) clearInterval(poll.current);
  }, []);

  const pick = async () => {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({
      type: ["application/zip", "application/x-zip-compressed"],
      copyToCacheDirectory: true,
    });
    const asset = res.assets?.[0];
    if (res.canceled || !asset) return;
    setBusy(true);
    try {
      const started = await uploadZip(api, asset.uri, asset.name, (r, t) => setProgress({ r, t }));
      setJob(started);
      poll.current = setInterval(async () => {
        const j = await api.getImport(started.id).catch(() => null);
        if (!j) return;
        setJob(j);
        if ((j.status === "completed" || j.status === "failed") && poll.current) clearInterval(poll.current);
      }, 2000);
    } catch {
      setError("Upload stopped. Pick the same zip again and it will pick up where it left off.");
    } finally {
      setBusy(false);
    }
  };

  const pct = progress ? Math.floor((progress.r / progress.t) * 100) : 0;
  return (
    <View style={[styles.screen, { gap: 14 }]}>
      <Text style={styles.body}>
        Pick a zip from Files: an AI chat export, notes, photos or a Memory Machine backup. Big files upload in pieces and
        resume if the connection drops.
      </Text>
      <HotButton label="Choose a zip" onPress={pick} busy={busy} />
      {progress ? (
        <Card>
          <Text style={styles.h2}>Uploading {pct}%</Text>
          <View style={{ height: 8, backgroundColor: theme.surface, borderRadius: 4, overflow: "hidden" }}>
            <View style={{ width: `${pct}%`, height: 8, backgroundColor: theme.primary }} />
          </View>
        </Card>
      ) : null}
      {job ? (
        <Card>
          <Text style={styles.h2}>Import {job.status}</Text>
          <NeonRule />
          {Object.entries(job.stats ?? {}).map(([k, v]) => (
            <Text key={k} style={styles.muted}>
              {k}: <Text style={styles.accent}>{v}</Text>
            </Text>
          ))}
          {job.error ? <Text style={styles.error}>{job.error}</Text> : null}
        </Card>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

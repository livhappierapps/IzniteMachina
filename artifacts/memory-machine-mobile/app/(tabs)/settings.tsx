import { useAuth } from "@clerk/expo";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";

import {
  getListProfilesQueryKey,
  useGetSettings,
  useListProfiles,
  useUpdateProfile,
} from "@workspace/api-client-react";
import type { Profile } from "@workspace/api-client-react";

import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { LoadError } from "@/components/LoadError";
import { MoreAppsCard } from "@/components/MoreAppsCard";
import { useProfile } from "@/contexts/ProfileContext";
import { useColors } from "@/hooks/useColors";
import { openLink } from "@/utils/actions";
import { failureReason, responseReason, restoreSucceeded } from "@/utils/failure-reason";
import { apiOriginOrEmpty, DEFAULT_PUBLIC_ORIGIN } from "@/utils/api-origin";

// Keep in step with the web app's model list.
const MODELS: Record<string, string[]> = {
  xai: ["grok-3", "grok-3-mini", "grok-2-1212"],
  openai: ["gpt-4o", "gpt-4o-mini", "gpt-4-turbo"],
  anthropic: ["claude-opus-4-5", "claude-sonnet-4-5", "claude-haiku-4-5"],
  google: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash"],
};

/** A whole number within range, or null when the text isn't one. */
function wholeNumber(text: string, min: number, max: number): number | null {
  const value = Number(text.trim());
  return text.trim() && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

export default function SettingsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { signOut } = useAuth();
  const { activeProfile, setActiveProfile } = useProfile();
  const { data: profiles, error: profilesError, refetch: refetchProfiles } = useListProfiles();
  const { data: globalSettings, error: settingsError, refetch: refetchSettings } = useGetSettings();
  const queryClient = useQueryClient();

  const profile = activeProfile ?? profiles?.[0] ?? null;
  const profileId = profile?.id;

  const updateProfile = useUpdateProfile();

  const [apiKey, setApiKey] = useState("");
  const [openAiKey, setOpenAiKey] = useState("");
  const [anthropicKey, setAnthropicKey] = useState("");
  const [googleKey, setGoogleKey] = useState("");
  const [model, setModel] = useState(profile?.defaultModel ?? "grok-3");
  const [maxCtx, setMaxCtx] = useState(String(profile?.maxContextMessages ?? 0));
  const [smartRetrieval, setSmartRetrieval] = useState(profile?.smartRetrieval ?? false);
  const [topN, setTopN] = useState(String(profile?.topNMemories ?? 5));
  const [saving, setSaving] = useState(false);

  const topPad = Platform.OS === "web" ? 67 : insets.top;
  const bottomPad = Platform.OS === "web" ? 34 : insets.bottom;

  useEffect(() => {
    if (profile) {
      setModel(profile.defaultModel);
      setMaxCtx(String(profile.maxContextMessages));
      setSmartRetrieval(profile.smartRetrieval);
      setTopN(String(profile.topNMemories));
    }
  }, [profileId, profile?.updatedAt]);

  // A key typed for one profile must not be saved to another.
  useEffect(() => {
    setApiKey("");
    setOpenAiKey("");
    setAnthropicKey("");
    setGoogleKey("");
  }, [profileId]);

  const handleSave = async () => {
    if (!profileId || saving) return;
    const maxContextMessages = wholeNumber(maxCtx, 0, 1000);
    if (maxContextMessages === null) {
      Alert.alert("Check max messages", "Enter a whole number from 0 to 1000. 0 means full history.");
      return;
    }
    const topNMemories = wholeNumber(topN, 1, 50);
    if (topNMemories === null) {
      Alert.alert("Check top N memories", "Enter a whole number from 1 to 50.");
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSaving(true);
    try {
      const body: Parameters<typeof updateProfile.mutateAsync>[0]["data"] = {
        defaultModel: model,
        maxContextMessages,
        smartRetrieval,
        topNMemories,
        ...(apiKey ? { apiKey } : {}),
        ...(openAiKey ? { openAiApiKey: openAiKey } : {}),
        ...(anthropicKey ? { anthropicApiKey: anthropicKey } : {}),
        ...(googleKey ? { googleApiKey: googleKey } : {}),
      };
      const updated = await updateProfile.mutateAsync({
        profileId,
        data: body,
      });
      // Update the cached list too, or switching profiles brings old values back.
      queryClient.setQueryData<Profile[]>(getListProfilesQueryKey(), (list) =>
        list?.map((p) => (p.id === updated.id ? (updated as Profile) : p)),
      );
      setActiveProfile(updated as Profile);
      setApiKey("");
      setOpenAiKey("");
      setAnthropicKey("");
      setGoogleKey("");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert("Saved", "Settings updated.");
    } catch (err) {
      Alert.alert("Settings not saved", failureReason(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = () => {
    Alert.alert("Sign Out", "Are you sure?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        style: "destructive",
        onPress: async () => {
          try {
            await signOut();
            router.replace("/");
          } catch (err) {
            Alert.alert("Couldn't sign out", failureReason(err));
          }
        },
      },
    ]);
  };

  const knownModels = MODELS[profile?.chatProvider ?? "xai"] ?? MODELS["xai"]!;
  // Always show the saved model, even if it is no longer offered.
  const availableModels =
    profile && !knownModels.includes(profile.defaultModel)
      ? [profile.defaultModel, ...knownModels]
      : knownModels;

  return (
    <KeyboardAwareScrollViewCompat
      keyboardShouldPersistTaps="handled"
      bottomOffset={24}
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={[styles.content, { paddingTop: topPad + 8, paddingBottom: bottomPad + 32 }]}
      showsVerticalScrollIndicator={false}
    >
      <Text style={[styles.pageTitle, { color: colors.foreground }]}>Settings</Text>

      {profile ? (
        <>
          {/* Profile Identity */}
          <SectionCard colors={colors} title="Profile" subtitle={`${profile.emoji} ${profile.name}`}>
            <InfoRow label="Provider" value={profile.chatProvider} colors={colors} />
            <InfoRow
              label="API Key"
              value={profile.hasApiKey ? "Configured ✓" : "Not set"}
              valueColor={profile.hasApiKey ? colors.primary : colors.destructive}
              colors={colors}
            />
          </SectionCard>

          {/* API Keys */}
          {profile.chatProvider === "xai" && (
            <SectionCard colors={colors} title="xAI API Key">
              <ApiKeyInput
                label={profile.hasApiKey ? "Replace xAI key" : "xAI API key"}
                value={apiKey}
                onChange={setApiKey}
                placeholder="xai-…"
                colors={colors}
              />
            </SectionCard>
          )}
          {profile.chatProvider === "openai" && (
            <SectionCard colors={colors} title="OpenAI API Key">
              <ApiKeyInput
                label={profile.hasOpenAiApiKey ? "Replace OpenAI key" : "OpenAI API key"}
                value={openAiKey}
                onChange={setOpenAiKey}
                placeholder="sk-…"
                colors={colors}
              />
            </SectionCard>
          )}
          {profile.chatProvider === "anthropic" && (
            <SectionCard colors={colors} title="Anthropic API Key">
              <ApiKeyInput
                label={profile.hasAnthropicApiKey ? "Replace Anthropic key" : "Anthropic API key"}
                value={anthropicKey}
                onChange={setAnthropicKey}
                placeholder="sk-ant-…"
                colors={colors}
              />
            </SectionCard>
          )}
          {profile.chatProvider === "google" && (
            <SectionCard colors={colors} title="Google API Key">
              <ApiKeyInput
                label={profile.hasGoogleApiKey ? "Replace Google key" : "Google API key"}
                value={googleKey}
                onChange={setGoogleKey}
                placeholder="AIza…"
                colors={colors}
              />
            </SectionCard>
          )}

          {/* Model */}
          <SectionCard colors={colors} title="AI Model">
            <View style={styles.modelList}>
              {availableModels.map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[
                    styles.modelChip,
                    {
                      backgroundColor: model === m ? colors.primary : colors.secondary,
                      borderColor: model === m ? colors.primary : colors.border,
                    },
                  ]}
                  onPress={() => setModel(m)}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.modelChipText,
                      { color: model === m ? colors.primaryForeground : colors.foreground },
                    ]}
                  >
                    {m}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </SectionCard>

          {/* Context */}
          <SectionCard colors={colors} title="Context Window">
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: colors.foreground }]}>Max messages</Text>
              <TextInput
                style={[styles.numInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.secondary }]}
                value={maxCtx}
                onChangeText={setMaxCtx}
                keyboardType="number-pad"
                placeholder="0"
                placeholderTextColor={colors.mutedForeground}
              />
            </View>
            <Text style={[styles.hint, { color: colors.mutedForeground }]}>
              0 = full history. Set 1–1000 to limit context.
            </Text>
          </SectionCard>

          {/* Smart Retrieval */}
          <SectionCard colors={colors} title="Smart Memory">
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: colors.foreground }]}>Smart retrieval</Text>
              <Switch
                value={smartRetrieval}
                onValueChange={setSmartRetrieval}
                trackColor={{ true: colors.primary, false: colors.muted }}
                thumbColor={colors.foreground}
              />
            </View>
            {smartRetrieval && (
              <View style={[styles.row, { marginTop: 8 }]}>
                <Text style={[styles.rowLabel, { color: colors.foreground }]}>Top N memories</Text>
                <TextInput
                  style={[styles.numInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.secondary }]}
                  value={topN}
                  onChangeText={setTopN}
                  keyboardType="number-pad"
                  placeholder="5"
                  placeholderTextColor={colors.mutedForeground}
                />
              </View>
            )}
          </SectionCard>

          {/* MCP Token */}
          {settingsError && !globalSettings && (
            <SectionCard colors={colors} title="MCP Token">
              <LoadError
                message={`Your MCP token didn't load. ${failureReason(settingsError)}`}
                onRetry={() => void refetchSettings()}
              />
            </SectionCard>
          )}
          {globalSettings?.mcpToken && (
            <SectionCard colors={colors} title="MCP Token">
              <Text style={[styles.mcpToken, { color: colors.mutedForeground }]} selectable numberOfLines={1}>
                {globalSettings.mcpToken}
              </Text>
            </SectionCard>
          )}

          {/* Save */}
          <TouchableOpacity
            style={[styles.saveBtn, { backgroundColor: colors.primary }, saving && styles.disabled]}
            onPress={handleSave}
            activeOpacity={0.8}
            disabled={saving}
          >
            {saving ? (
              <ActivityIndicator color={colors.primaryForeground} />
            ) : (
              <Text style={[styles.saveBtnText, { color: colors.primaryForeground }]}>Save Settings</Text>
            )}
          </TouchableOpacity>
        </>
      ) : (
        <View style={styles.center}>
          {profilesError ? (
            <LoadError
              message={`Your profile settings didn't load. ${failureReason(profilesError)}`}
              onRetry={() => void refetchProfiles()}
            />
          ) : (
            <ActivityIndicator color={colors.primary} />
          )}
        </View>
      )}

      {/* Security */}
      <SecuritySection colors={colors} />

      {/* Activity Log */}
      <AuditLogSection colors={colors} />

      <MoreAppsCard />

      {/* Legal */}
      {(() => {
        const legalBase = apiOriginOrEmpty(process.env.EXPO_PUBLIC_DOMAIN) || DEFAULT_PUBLIC_ORIGIN;
        return (
          <View style={[styles.card, { marginTop: 4 }]}>
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: colors.mutedForeground }]}>LEGAL</Text>
            </View>
            <View style={[styles.cardBody, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <TouchableOpacity
                style={styles.infoRow}
                onPress={() => openLink(`${legalBase}/privacy`)}
                activeOpacity={0.7}
              >
                <Text style={[styles.infoLabel, { color: colors.foreground }]}>Privacy Policy</Text>
                <Feather name="external-link" size={14} color={colors.mutedForeground} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.infoRow, { borderBottomWidth: 0 }]}
                onPress={() => openLink(`${legalBase}/terms`)}
                activeOpacity={0.7}
              >
                <Text style={[styles.infoLabel, { color: colors.foreground }]}>Terms of Service</Text>
                <Feather name="external-link" size={14} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>
          </View>
        );
      })()}

      {/* Sign Out */}
      <TouchableOpacity style={[styles.signOutBtn, { borderColor: colors.destructive }]} onPress={handleSignOut} activeOpacity={0.8}>
        <Feather name="log-out" size={16} color={colors.destructive} />
        <Text style={[styles.signOutText, { color: colors.destructive }]}>Sign Out</Text>
      </TouchableOpacity>
    </KeyboardAwareScrollViewCompat>
  );
}

function SectionCard({
  colors,
  title,
  subtitle,
  children,
}: {
  colors: ReturnType<typeof import("@/hooks/useColors").useColors>;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={[styles.cardTitle, { color: colors.mutedForeground }]}>{title.toUpperCase()}</Text>
        {subtitle && <Text style={[styles.cardSubtitle, { color: colors.foreground }]}>{subtitle}</Text>}
      </View>
      <View style={[styles.cardBody, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {children}
      </View>
    </View>
  );
}

function InfoRow({
  label,
  value,
  valueColor,
  colors,
}: {
  label: string;
  value: string;
  valueColor?: string;
  colors: ReturnType<typeof import("@/hooks/useColors").useColors>;
}) {
  return (
    <View style={[styles.infoRow, { borderBottomColor: colors.border }]}>
      <Text style={[styles.infoLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.infoValue, { color: valueColor ?? colors.foreground }]}>{value}</Text>
    </View>
  );
}

function ApiKeyInput({
  label,
  value,
  onChange,
  placeholder,
  colors,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  colors: ReturnType<typeof import("@/hooks/useColors").useColors>;
}) {
  const [show, setShow] = useState(false);
  return (
    <View>
      <Text style={[styles.inputLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <View style={[styles.keyInputRow, { backgroundColor: colors.secondary, borderColor: colors.border }]}>
        <TextInput
          style={[styles.keyInput, { color: colors.foreground }]}
          value={value}
          onChangeText={onChange}
          secureTextEntry={!show}
          placeholder={placeholder}
          placeholderTextColor={colors.mutedForeground}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TouchableOpacity onPress={() => setShow((v) => !v)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Feather name={show ? "eye-off" : "eye"} size={16} color={colors.mutedForeground} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

function formatMobileBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function SecuritySection({ colors }: { colors: ReturnType<typeof import("@/hooks/useColors").useColors> }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const domain = apiOriginOrEmpty(process.env.EXPO_PUBLIC_DOMAIN);

  const [devices, setDevices] = useState<{ id: number; label: string; lastSeen: string; expiresAt: string }[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [deviceStep, setDeviceStep] = useState<"idle" | "labeling" | "challenging" | "verifying">("idle");
  const [deviceLabel, setDeviceLabel] = useState("My Phone");
  const [deviceToken, setDeviceToken] = useState("");
  const [otp, setOtp] = useState("");
  const [otpInline, setOtpInline] = useState("");
  const [otpSent, setOtpSent] = useState(false);

  const [snapshots, setSnapshots] = useState<{ id: number; label: string; sizeBytes: number; createdAt: string; expiresAt: string }[]>([]);
  const [snapshotsLoading, setSnapshotsLoading] = useState(true);
  const [snapshotsError, setSnapshotsError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [restoring, setRestoring] = useState<number | null>(null);

  const authHeaders = useCallback(async () => {
    const token = await getToken();
    return { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` };
  }, [getToken]);

  const loadDevices = useCallback(async () => {
    try {
      const hdrs = await authHeaders();
      const res = await fetch(`${domain}/api/security/devices`, { headers: hdrs });
      if (!res.ok) {
        setDevicesError(await responseReason(res));
        return;
      }
      setDevices(await res.json());
      setDevicesError(null);
    } catch (err) {
      setDevicesError(failureReason(err));
    } finally {
      setDevicesLoading(false);
    }
  }, [authHeaders, domain]);

  const loadSnapshots = useCallback(async () => {
    try {
      const hdrs = await authHeaders();
      const res = await fetch(`${domain}/api/security/snapshots`, { headers: hdrs });
      if (!res.ok) {
        setSnapshotsError(await responseReason(res));
        return;
      }
      setSnapshots(await res.json());
      setSnapshotsError(null);
    } catch (err) {
      setSnapshotsError(failureReason(err));
    } finally {
      setSnapshotsLoading(false);
    }
  }, [authHeaders, domain]);

  useEffect(() => {
    loadDevices();
    loadSnapshots();
  }, [loadDevices, loadSnapshots]);

  const handleChallenge = async () => {
    const label = deviceLabel.trim();
    if (!label) {
      Alert.alert("Name needed", "Give this device a name so you can recognize it later.");
      return;
    }
    setDeviceStep("challenging");
    try {
      const hdrs = await authHeaders();
      const res = await fetch(`${domain}/api/security/devices/challenge`, {
        method: "POST",
        headers: hdrs,
        body: JSON.stringify({ label }),
      });
      const data = await res.json();
      if (!res.ok) {
        Alert.alert("Error", data.error ?? "Failed to send code");
        setDeviceStep("labeling");
        return;
      }
      setDeviceToken(data.deviceToken);
      setOtpSent(data.sent);
      if (!data.sent && data.otp) setOtpInline(data.otp);
      setDeviceStep("verifying");
    } catch {
      Alert.alert("Error", "Could not reach the server");
      setDeviceStep("labeling");
    }
  };

  const handleVerify = async () => {
    if (otp.length !== 6) {
      Alert.alert("Code needed", "Enter the full 6-digit code.");
      return;
    }
    setDeviceStep("challenging");
    try {
      const hdrs = await authHeaders();
      const res = await fetch(`${domain}/api/security/devices/verify`, {
        method: "POST",
        headers: hdrs,
        body: JSON.stringify({ otp, label: deviceLabel.trim(), deviceToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        Alert.alert("Invalid code", data.error ?? "Verification failed");
        setDeviceStep("verifying");
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert("Device trusted", `${deviceLabel} is now trusted for 90 days.`);
      setDeviceStep("idle");
      setDeviceLabel("My Phone");
      setOtp("");
      setOtpInline("");
      setDeviceToken("");
      setDevicesLoading(true);
      loadDevices();
    } catch {
      Alert.alert("Error", "Could not reach the server");
      setDeviceStep("verifying");
    }
  };

  const handleRevokeDevice = (id: number, label: string) => {
    Alert.alert("Revoke Device", `Remove "${label}" from trusted devices?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Revoke",
        style: "destructive",
        onPress: async () => {
          try {
            const hdrs = await authHeaders();
            const res = await fetch(`${domain}/api/security/devices/${id}`, { method: "DELETE", headers: hdrs });
            if (res.ok) setDevices((d) => d.filter((x) => x.id !== id));
            else Alert.alert("Device not revoked", await responseReason(res));
          } catch (err) {
            Alert.alert("Device not revoked", failureReason(err));
          }
        },
      },
    ]);
  };

  const handleCreateSnapshot = async () => {
    setCreating(true);
    try {
      const hdrs = await authHeaders();
      const res = await fetch(`${domain}/api/security/snapshots`, {
        method: "POST",
        headers: hdrs,
        body: JSON.stringify({ label: `Snapshot ${new Date().toLocaleDateString()}` }),
      });
      if (res.ok) {
        const snap = await res.json();
        setSnapshots((s) => [snap, ...s]);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert("Snapshot created", `${formatMobileBytes(snap.sizeBytes)} — expires ${new Date(snap.expiresAt).toLocaleDateString()}`);
      } else {
        Alert.alert("Snapshot not created", await responseReason(res));
      }
    } catch {
      Alert.alert("Error", "Could not reach the server");
    } finally {
      setCreating(false);
    }
  };

  const handleRestoreSnapshot = (id: number, label: string) => {
    if (restoring !== null) {
      Alert.alert("Restore in progress", "Wait for the current restore to finish first.");
      return;
    }
    Alert.alert("Restore Snapshot", `Restore "${label}"? Threads will be re-imported with a "(Restored)" prefix.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Restore",
        onPress: async () => {
          setRestoring(id);
          try {
            const hdrs = await authHeaders();
            const res = await fetch(`${domain}/api/security/snapshots/${id}/restore`, {
              method: "POST",
              headers: hdrs,
            });
            if (!res.ok) {
              Alert.alert("Restore failed", await responseReason(res));
              return;
            }
            if (!restoreSucceeded(await res.text())) {
              Alert.alert("Restore failed", "The server couldn't finish restoring this snapshot. Check your vault before trying again, as some conversations may already be back.");
              return;
            }
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            void queryClient.invalidateQueries({ queryKey: ["/api/threads"] });
            Alert.alert("Restore complete", "Your conversations have been restored.");
          } catch (err) {
            Alert.alert("Restore failed", failureReason(err));
          } finally {
            setRestoring(null);
          }
        },
      },
    ]);
  };

  const handleDeleteSnapshot = (id: number) => {
    Alert.alert("Delete Snapshot", "This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            const hdrs = await authHeaders();
            const res = await fetch(`${domain}/api/security/snapshots/${id}`, { method: "DELETE", headers: hdrs });
            if (res.ok) setSnapshots((s) => s.filter((x) => x.id !== id));
            else Alert.alert("Snapshot not deleted", await responseReason(res));
          } catch (err) {
            Alert.alert("Snapshot not deleted", failureReason(err));
          }
        },
      },
    ]);
  };

  return (
    <>
      <SectionCard colors={colors} title="Trusted Devices">
        {devicesLoading ? (
          <ActivityIndicator color={colors.primary} size="small" />
        ) : (
          <>
            {devicesError && (
              <LoadError
                message={`Trusted devices didn't load. ${devicesError}`}
                onRetry={() => { setDevicesLoading(true); void loadDevices(); }}
              />
            )}
            {devices.map((d) => (
              <View key={d.id} style={[secStyles.deviceRow, { borderBottomColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.foreground, fontSize: 14, fontFamily: "Inter_500Medium" }}>{d.label}</Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 12, fontFamily: "Inter_400Regular" }}>
                    Last seen {new Date(d.lastSeen).toLocaleDateString()}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => handleRevokeDevice(d.id, d.label)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Feather name="trash-2" size={16} color={colors.destructive} />
                </TouchableOpacity>
              </View>
            ))}

            {deviceStep === "idle" && (
              <TouchableOpacity style={[secStyles.actionBtn, { borderColor: colors.primary }]} onPress={() => setDeviceStep("labeling")} activeOpacity={0.7}>
                <Feather name="plus" size={14} color={colors.primary} />
                <Text style={[secStyles.actionBtnText, { color: colors.primary }]}>Trust This Device</Text>
              </TouchableOpacity>
            )}

            {deviceStep === "labeling" && (
              <View style={{ gap: 8 }}>
                <TextInput
                  style={[styles.numInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.secondary, width: "100%" }]}
                  value={deviceLabel}
                  onChangeText={setDeviceLabel}
                  placeholder="Device name (e.g. My iPhone)"
                  placeholderTextColor={colors.mutedForeground}
                />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TouchableOpacity style={[secStyles.actionBtn, { borderColor: colors.primary, flex: 1 }]} onPress={handleChallenge} activeOpacity={0.7}>
                    <Text style={[secStyles.actionBtnText, { color: colors.primary }]}>Send Code</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setDeviceStep("idle")} style={{ padding: 8 }}>
                    <Feather name="x" size={16} color={colors.mutedForeground} />
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {deviceStep === "challenging" && <ActivityIndicator color={colors.primary} size="small" />}

            {deviceStep === "verifying" && (
              <View style={{ gap: 8 }}>
                <Text style={{ color: colors.mutedForeground, fontSize: 13, fontFamily: "Inter_400Regular" }}>
                  {otpSent
                    ? "Enter the 6-digit code we emailed you."
                    : `Your code: `}
                  {!otpSent && (
                    <Text style={{ color: colors.primary, fontFamily: "Inter_700Bold" }}>{otpInline}</Text>
                  )}
                </Text>
                <TextInput
                  style={[styles.numInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.secondary, width: "100%" }]}
                  value={otp}
                  onChangeText={setOtp}
                  placeholder="6-digit code"
                  placeholderTextColor={colors.mutedForeground}
                  keyboardType="number-pad"
                  maxLength={6}
                />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TouchableOpacity
                    style={[secStyles.actionBtn, { borderColor: colors.primary, flex: 1, opacity: otp.length !== 6 ? 0.5 : 1 }]}
                    onPress={handleVerify}
                    activeOpacity={0.7}
                  >
                    <Text style={[secStyles.actionBtnText, { color: colors.primary }]}>Verify</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => { setDeviceStep("idle"); setOtp(""); }} style={{ padding: 8 }}>
                    <Feather name="x" size={16} color={colors.mutedForeground} />
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </>
        )}
      </SectionCard>

      <SectionCard colors={colors} title="Data Snapshots">
        {snapshotsLoading ? (
          <ActivityIndicator color={colors.primary} size="small" />
        ) : (
          <>
            {snapshotsError && (
              <LoadError
                message={`Snapshots didn't load. ${snapshotsError}`}
                onRetry={() => { setSnapshotsLoading(true); void loadSnapshots(); }}
              />
            )}
            {snapshots.length === 0 && !snapshotsError && (
              <Text style={{ color: colors.mutedForeground, fontSize: 13, fontFamily: "Inter_400Regular" }}>
                No snapshots yet.
              </Text>
            )}
            {snapshots.map((s) => (
              <View key={s.id} style={[secStyles.deviceRow, { borderBottomColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.foreground, fontSize: 14, fontFamily: "Inter_500Medium" }}>{s.label}</Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 12, fontFamily: "Inter_400Regular" }}>
                    {formatMobileBytes(s.sizeBytes)} · {new Date(s.createdAt).toLocaleDateString()}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", gap: 12 }}>
                  {restoring === s.id ? (
                    <ActivityIndicator color={colors.primary} size="small" />
                  ) : (
                    <TouchableOpacity onPress={() => handleRestoreSnapshot(s.id, s.label)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                      <Feather name="rotate-ccw" size={16} color={colors.primary} />
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity onPress={() => handleDeleteSnapshot(s.id)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Feather name="trash-2" size={16} color={colors.destructive} />
                  </TouchableOpacity>
                </View>
              </View>
            ))}
            <TouchableOpacity
              style={[secStyles.actionBtn, { borderColor: colors.primary, opacity: creating ? 0.5 : 1 }]}
              onPress={handleCreateSnapshot}
              disabled={creating}
              activeOpacity={0.7}
            >
              {creating ? <ActivityIndicator color={colors.primary} size="small" /> : <Feather name="plus" size={14} color={colors.primary} />}
              <Text style={[secStyles.actionBtnText, { color: colors.primary }]}>Create Snapshot</Text>
            </TouchableOpacity>
          </>
        )}
      </SectionCard>
    </>
  );
}

function AuditLogSection({ colors }: { colors: ReturnType<typeof import("@/hooks/useColors").useColors> }) {
  const { getToken } = useAuth();
  const domain = apiOriginOrEmpty(process.env.EXPO_PUBLIC_DOMAIN);
  const [events, setEvents] = useState<
    { id: number; action: string; metadata: Record<string, unknown> | null; ip: string | null; createdAt: string }[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const token = await getToken();
        const res = await fetch(`${domain}/api/security/audit-log`, {
          headers: { Authorization: `Bearer ${token ?? ""}` },
        });
        if (!res.ok) {
          const reason = await responseReason(res);
          if (!cancelled) setError(reason);
          return;
        }
        const loaded = await res.json();
        if (!cancelled) setEvents(loaded);
      } catch (err) {
        if (!cancelled) setError(failureReason(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [getToken, domain, attempt]);

  const ACTION_LABEL: Record<string, string> = {
    sign_in: "Sign-in",
    keyphrase_set: "Keyphrase updated",
    keyphrase_verified: "Keyphrase verified",
    device_registered: "Device trusted",
    device_revoked: "Device revoked",
    snapshot_created: "Snapshot created",
    snapshot_restored: "Snapshot restored",
    snapshot_deleted: "Snapshot deleted",
    deletion_requested: "Deletion requested",
  };

  const ACTION_ICON: Record<string, string> = {
    sign_in: "log-in",
    keyphrase_set: "key",
    keyphrase_verified: "key",
    device_registered: "smartphone",
    device_revoked: "smartphone",
    snapshot_created: "archive",
    snapshot_restored: "rotate-ccw",
    snapshot_deleted: "trash-2",
    deletion_requested: "alert-triangle",
  };

  function formatTs(iso: string): string {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) +
      " " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }

  return (
    <SectionCard colors={colors} title="Activity Log" subtitle="Last 90 days of security events">
      {loading ? (
        <ActivityIndicator color={colors.primary} size="small" />
      ) : error ? (
        <LoadError
          message={`Your activity log didn't load. ${error}`}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : events.length === 0 ? (
        <Text style={[styles.hint, { color: colors.mutedForeground, textAlign: "center", paddingVertical: 12 }]}>
          No security events recorded yet.
        </Text>
      ) : (
        events.map((ev) => (
          <View key={ev.id} style={[secStyles.deviceRow, { borderBottomColor: colors.border }]}>
            <Feather name={(ACTION_ICON[ev.action] ?? "shield") as any} size={14} color={colors.primary} />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={[styles.infoLabel, { color: colors.foreground, fontSize: 13 }]}>
                {ACTION_LABEL[ev.action] ?? ev.action}
              </Text>
              {ev.ip && (
                <Text style={[styles.hint, { color: colors.mutedForeground }]}>{ev.ip}</Text>
              )}
            </View>
            <Text style={[styles.hint, { color: colors.mutedForeground, textAlign: "right" }]}>
              {formatTs(ev.createdAt)}
            </Text>
          </View>
        ))
      )}
    </SectionCard>
  );
}

const secStyles = StyleSheet.create({
  deviceRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    alignSelf: "flex-start",
    marginTop: 4,
  },
  actionBtnText: { fontSize: 13, fontFamily: "Inter_500Medium" },
});

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, gap: 16 },
  pageTitle: { fontSize: 24, fontFamily: "Inter_700Bold", marginBottom: 4 },
  card: { gap: 6 },
  cardHeader: { paddingHorizontal: 4, gap: 2 },
  cardTitle: { fontSize: 11, fontFamily: "Inter_600SemiBold", letterSpacing: 0.8 },
  cardSubtitle: { fontSize: 14, fontFamily: "Inter_500Medium" },
  cardBody: { borderRadius: 12, borderWidth: 1, overflow: "hidden", padding: 12, gap: 8 },
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  infoLabel: { fontSize: 14, fontFamily: "Inter_400Regular" },
  infoValue: { fontSize: 14, fontFamily: "Inter_500Medium" },
  inputLabel: { fontSize: 13, fontFamily: "Inter_500Medium", marginBottom: 6 },
  keyInputRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 44,
    gap: 8,
  },
  keyInput: { flex: 1, fontSize: 14, fontFamily: "Inter_400Regular" },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowLabel: { fontSize: 15, fontFamily: "Inter_400Regular" },
  numInput: {
    width: 72,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    textAlign: "center",
    fontSize: 15,
    fontFamily: "Inter_500Medium",
  },
  hint: { fontSize: 12, fontFamily: "Inter_400Regular" },
  modelList: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  modelChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  modelChipText: { fontSize: 13, fontFamily: "Inter_500Medium" },
  mcpToken: { fontSize: 12, fontFamily: "Inter_400Regular" },
  saveBtn: {
    height: 52,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  disabled: { opacity: 0.6 },
  saveBtnText: { fontSize: 16, fontFamily: "Inter_600SemiBold" },
  signOutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 8,
  },
  signOutText: { fontSize: 15, fontFamily: "Inter_600SemiBold" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 40 },
});

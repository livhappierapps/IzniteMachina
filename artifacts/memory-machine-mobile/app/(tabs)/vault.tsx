import { useAuth } from "@clerk/expo";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  useCreateThread,
  useListProfiles,
  useListThreads,
  useUpdateThread,
  getListThreadsQueryKey,
} from "@workspace/api-client-react";
import type { Thread } from "@workspace/api-client-react";

import { ImportProgressBanner } from "@/components/ImportProgressBanner";
import { ImportSheet } from "@/components/ImportSheet";
import { LoadError } from "@/components/LoadError";
import { ProfileSwitcher } from "@/components/ProfileSwitcher";
import { checkDeletable, ThreadDeletionModal } from "@/components/ThreadDeletionModal";
import { useImport } from "@/contexts/ImportContext";
import { useProfile } from "@/contexts/ProfileContext";
import { useIncomingShareContext } from "@/contexts/IncomingShareContext";
import { useColors } from "@/hooks/useColors";
import { failureReason } from "@/utils/failure-reason";

export default function VaultScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { signOut } = useAuth();
  const { activeProfile, setActiveProfile, activeProfileId, storedProfileId, storedProfileLoaded } = useProfile();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [profileSwitcherOpen, setProfileSwitcherOpen] = useState(false);
  const [importSheetOpen, setImportSheetOpen] = useState(false);

  // Import context — gives us live phase/result so we can show the banner and toast.
  const { phase: importPhase, result: importResult } = useImport();

  // Toast state — shown briefly after an import completes or fails.
  const [toast, setToast] = useState<{ message: string; isError: boolean } | null>(null);
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const prevImportPhase = useRef(importPhase);

  const showToast = useCallback((message: string, isError: boolean) => {
    setToast({ message, isError });
    Animated.sequence([
      Animated.timing(toastOpacity, { toValue: 1, duration: 250, useNativeDriver: true }),
      Animated.delay(3000),
      Animated.timing(toastOpacity, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start(({ finished }) => {
      // A newer toast stops this animation; don't clear the newer message.
      if (finished) setToast(null);
    });
  }, [toastOpacity]);

  // Share-intent integration: incomingFile is set by the tab layout's
  // useIncomingShare call (which also navigates here) so the import sheet
  // opens regardless of which tab was active when the ZIP was shared.
  const { incomingFile, clearIncoming } = useIncomingShareContext();
  useEffect(() => {
    if (incomingFile) {
      setImportSheetOpen(true);
    }
  }, [incomingFile]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const topPad = Platform.OS === "web" ? 67 : insets.top;

  const { data: profiles, error: profilesError, refetch: refetchProfiles } = useListProfiles();

  // Watch for import phase transitions to "done" / "error" / "interrupted"
  // so we can refresh the thread list and surface a result toast, even when
  // the ImportSheet has been dismissed.
  const refetchRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!profiles || profiles.length === 0 || !storedProfileLoaded) return;
    if (!activeProfile) {
      const restored = storedProfileId
        ? profiles.find((p) => p.id === storedProfileId)
        : undefined;
      setActiveProfile(restored ?? profiles[0]!);
      return;
    }
    // Follow changes made elsewhere, such as the web app.
    const latest = profiles.find((p) => p.id === activeProfile.id);
    if (!latest) setActiveProfile(profiles[0]!);
    else if (latest.updatedAt > activeProfile.updatedAt) setActiveProfile(latest);
  }, [profiles, activeProfile, setActiveProfile, storedProfileId, storedProfileLoaded]);

  // Wait for the profile before listing threads, so the first load isn't a mix
  // of every profile. If profiles can't load, show what we can.
  const threadsEnabled = activeProfileId !== undefined || !!profilesError;
  const threadsParams = {
    search: debouncedSearch || undefined,
    archived: showArchived,
    profileId: activeProfileId,
    source: "chat",
  } as const;

  const {
    data: threads,
    isLoading,
    error: threadsError,
    refetch,
    isRefetching,
  } = useListThreads(threadsParams, {
    query: { queryKey: getListThreadsQueryKey(threadsParams), enabled: threadsEnabled },
  });

  // Keep a stable ref to refetch so the phase-watcher effect can call it
  // without being in its dependency array (avoids looping).
  refetchRef.current = refetch;

  const notesParams = { profileId: activeProfileId, source: "mcp" } as const;
  const {
    data: notes,
    error: notesError,
    refetch: refetchNotes,
    isRefetching: isRefetchingNotes,
    dataUpdatedAt: notesUpdatedAt,
  } = useListThreads(
    notesParams,
    // Poll every 30 s so MCP memories saved by Leo in Grok sessions appear
    // automatically — no manual export or pull-to-refresh needed.
    { query: { queryKey: getListThreadsQueryKey(notesParams), refetchInterval: 30_000, enabled: threadsEnabled } },
  );

  const [notesExpanded, setNotesExpanded] = useState(true);
  const [notesPinnedOnly, setNotesPinnedOnly] = useState(false);
  const [notesRecentOnly, setNotesRecentOnly] = useState(false);
  // Recompute on render (including each sync) so the rolling window stays current.
  const now = Date.now();
  const recentCutoff = now - 7 * 24 * 60 * 60 * 1000;
  const displayedNotes = notes?.filter((note) => {
    if (notesPinnedOnly && !note.pinned) return false;
    if (!notesRecentOnly) return true;
    const createdAt = new Date(note.createdAt).getTime();
    return createdAt >= recentCutoff && createdAt <= now;
  });
  const hasNotesFilters = notesPinnedOnly || notesRecentOnly;

  // When the import transitions to a terminal phase (done / error / interrupted)
  // refresh the thread list and show a brief result toast at the top of the screen.
  useEffect(() => {
    const prev = prevImportPhase.current;
    prevImportPhase.current = importPhase;

    const wasActive = prev === "uploading" || prev === "processing";
    if (!wasActive) return;

    if (importPhase === "done") {
      void refetchRef.current?.();
      clearIncoming();
      const n = importResult?.imported ?? 0;
      showToast(
        `✓ ${n} conversation${n === 1 ? "" : "s"} imported`,
        false,
      );
    } else if (importPhase === "error") {
      showToast("Import failed — tap the banner for details", true);
    } else if (importPhase === "interrupted") {
      void refetchRef.current?.();
      clearIncoming();
      showToast("Import may be incomplete — check your vault", true);
    }
  }, [importPhase, importResult, clearIncoming, showToast]);

  const createThread = useCreateThread();
  const updateThread = useUpdateThread();
  const [deletionThread, setDeletionThread] = useState<Thread | null>(null);
  const creatingThread = useRef(false);
  const handleNewThread = useCallback(async () => {
    if (creatingThread.current) return;
    creatingThread.current = true;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const result = await createThread.mutateAsync({
        data: {
          title: "New conversation",
          profileId: activeProfileId,
        },
      });
      await refetch();
      router.push(`/thread/${result.id}`);
    } catch (err) {
      Alert.alert("Couldn't start a conversation", failureReason(err));
    } finally {
      creatingThread.current = false;
    }
  }, [createThread, activeProfileId, refetch]);

  const handleRefetchAll = useCallback(async () => {
    const results = await Promise.all([refetch(), refetchNotes()]);
    const failed = results.find((r) => r.isError);
    if (failed) showToast(`Couldn't refresh. ${failureReason(failed.error)}`, true);
  }, [refetch, refetchNotes, showToast]);

  const handleSignOut = useCallback(async () => {
    try {
      await signOut();
      router.replace("/");
    } catch (err) {
      Alert.alert("Couldn't sign out", failureReason(err));
    }
  }, [signOut]);

  const handleDelete = useCallback(
    (thread: Thread) => {
      if (!checkDeletable(thread)) return;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setDeletionThread(thread);
    },
    [],
  );

  const handlePin = useCallback(
    async (thread: Thread) => {
      Haptics.selectionAsync();
      try {
        await updateThread.mutateAsync({
          threadId: thread.id,
          data: { pinned: !thread.pinned },
        });
        await refetch();
      } catch (err) {
        Alert.alert(`Couldn't ${thread.pinned ? "unpin" : "pin"} this conversation`, failureReason(err));
      }
    },
    [updateThread, refetch],
  );

  const renderThread = useCallback(
    ({ item }: { item: Thread }) => (
      <ThreadRow
        thread={item}
        colors={colors}
        onPress={() => router.push(`/thread/${item.id}`)}
        onDelete={() => handleDelete(item)}
        onPin={() => handlePin(item)}
      />
    ),
    [colors, handleDelete, handlePin],
  );

  const pinnedThreads = threads?.filter((t) => t.pinned) ?? [];
  const unpinnedThreads = threads?.filter((t) => !t.pinned) ?? [];
  // Search results arrive ranked by relevance, so keep their order.
  const displayedThreads = debouncedSearch
    ? threads ?? []
    : [...pinnedThreads, ...unpinnedThreads];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 8, borderBottomColor: colors.border }]}>
        <View style={styles.headerTop}>
          <TouchableOpacity
            style={[styles.profileBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={() => setProfileSwitcherOpen(true)}
            activeOpacity={0.7}
          >
            <Text style={styles.profileEmoji}>{activeProfile?.emoji ?? "🧠"}</Text>
            <Text style={[styles.profileName, { color: colors.foreground }]} numberOfLines={1}>
              {activeProfile?.name ?? (profilesError ? "Unavailable" : "Loading…")}
            </Text>
            <Feather name="chevron-down" size={14} color={colors.mutedForeground} />
          </TouchableOpacity>

          <View style={styles.headerActions}>
            <TouchableOpacity
              style={[styles.iconBtn, { backgroundColor: colors.card }]}
              onPress={() => setShowArchived((v) => !v)}
              activeOpacity={0.7}
            >
              <Feather
                name="archive"
                size={18}
                color={showArchived ? colors.primary : colors.mutedForeground}
              />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.iconBtn, { backgroundColor: colors.card }]}
              onPress={() => setImportSheetOpen(true)}
              activeOpacity={0.7}
            >
              <Feather name="upload" size={18} color={colors.mutedForeground} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.iconBtn, { backgroundColor: colors.primary }]}
              onPress={handleNewThread}
              activeOpacity={0.8}
            >
              <Feather name="edit-2" size={18} color={colors.primaryForeground} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Import progress banner — slides in while an import runs in the background */}
        <ImportProgressBanner onPress={() => setImportSheetOpen(true)} />

        {/* Search */}
        <View style={[styles.searchRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Feather name="search" size={16} color={colors.mutedForeground} />
          <TextInput
            style={[styles.searchInput, { color: colors.foreground }]}
            value={search}
            onChangeText={setSearch}
            placeholder="Search vaults…"
            placeholderTextColor={colors.mutedForeground}
            returnKeyType="search"
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch("")} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Feather name="x" size={14} color={colors.mutedForeground} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Result toast — auto-dismisses after ~3 s */}
      {toast && (
        <Animated.View
          style={[
            styles.toast,
            {
              backgroundColor: toast.isError ? colors.destructive : colors.primary,
              opacity: toastOpacity,
            },
          ]}
          pointerEvents="none"
        >
          <Text style={styles.toastText}>{toast.message}</Text>
        </Animated.View>
      )}

      {/* List */}
      {isLoading || !threadsEnabled ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : (
        <FlatList
          data={displayedThreads}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderThread}
          refreshing={isRefetching}
          onRefresh={handleRefetchAll}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            notes && notes.length > 0 && !showArchived && !search ? (
              <View style={styles.notesSection}>
                <TouchableOpacity
                  style={styles.notesSectionHeader}
                  onPress={() => setNotesExpanded((v) => !v)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Leo Memories"
                  accessibilityState={{ expanded: notesExpanded }}
                >
                  <Feather name="zap" size={14} color={colors.primary} />
                  <Text style={[styles.notesSectionTitle, { color: colors.mutedForeground }]}>
                    Leo Memories
                  </Text>
                  <Text style={[styles.notesSectionCount, { color: colors.mutedForeground }]}>
                    {hasNotesFilters ? `${displayedNotes?.length ?? 0} / ${notes.length}` : notes.length}
                  </Text>
                  {/* Live sync indicator */}
                  <View style={styles.liveBadge}>
                    <View
                      style={[
                        styles.liveDot,
                        { backgroundColor: isRefetchingNotes ? colors.mutedForeground : "#22c55e" },
                      ]}
                    />
                    <Text style={[styles.liveLabel, { color: isRefetchingNotes ? colors.mutedForeground : "#22c55e" }]}>
                      {isRefetchingNotes ? "syncing" : "live"}
                    </Text>
                  </View>
                  <Feather
                    name={notesExpanded ? "chevron-up" : "chevron-down"}
                    size={14}
                    color={colors.mutedForeground}
                  />
                </TouchableOpacity>
                {(notes.length > 5 || hasNotesFilters) && (
                  <View style={styles.notesFilterControls}>
                    <TouchableOpacity
                      style={styles.notesFilterToggle}
                      onPress={() => setNotesPinnedOnly((value) => !value)}
                      accessibilityRole="switch"
                      accessibilityLabel="Pinned only"
                      accessibilityState={{ checked: notesPinnedOnly }}
                      activeOpacity={0.7}
                    >
                      <Feather
                        name={notesPinnedOnly ? "check-square" : "square"}
                        size={16}
                        color={notesPinnedOnly ? colors.primary : colors.mutedForeground}
                      />
                      <Text style={[styles.notesFilterLabel, { color: notesPinnedOnly ? colors.primary : colors.mutedForeground }]}>
                        Pinned only
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.notesFilterToggle}
                      onPress={() => setNotesRecentOnly((value) => !value)}
                      accessibilityRole="switch"
                      accessibilityLabel="Last 7 days"
                      accessibilityState={{ checked: notesRecentOnly }}
                      activeOpacity={0.7}
                    >
                      <Feather
                        name={notesRecentOnly ? "check-square" : "square"}
                        size={16}
                        color={notesRecentOnly ? colors.primary : colors.mutedForeground}
                      />
                      <Text style={[styles.notesFilterLabel, { color: notesRecentOnly ? colors.primary : colors.mutedForeground }]}>
                        Last 7 days
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
                {notesExpanded && hasNotesFilters && displayedNotes?.length === 0 && (
                  <Text style={[styles.notesEmpty, { color: colors.mutedForeground }]}>
                    {notesPinnedOnly && notesRecentOnly
                      ? "No pinned Leo memories from the last 7 days. Turn off the filters to see all memories."
                      : notesRecentOnly
                        ? "No Leo memories from the last 7 days. Turn off Last 7 days to see all memories."
                        : "No pinned Leo memories yet. Turn off Pinned only to see all memories."}
                  </Text>
                )}
                {notesExpanded && displayedNotes?.map((note) => (
                  <TouchableOpacity
                    key={note.id}
                    style={[styles.noteRow, { borderBottomColor: colors.border }]}
                    onPress={() => router.push(`/thread/${note.id}`)}
                    activeOpacity={0.7}
                  >
                    <View style={styles.noteRowMain}>
                      <Text style={[styles.noteRowTitle, { color: colors.foreground }]} numberOfLines={1}>
                        {note.title}
                      </Text>
                      <Text style={[styles.noteRowMeta, { color: colors.mutedForeground }]}>
                        Leo memory · synced {new Date(note.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                      </Text>
                    </View>
                    <Feather name="chevron-right" size={16} color={colors.muted} />
                  </TouchableOpacity>
                ))}
                {notesUpdatedAt > 0 && (
                  <Text style={[styles.notesLastSynced, { color: colors.mutedForeground }]}>
                    Last synced {new Date(notesUpdatedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                  </Text>
                )}
                <View style={[styles.notesDivider, { backgroundColor: colors.border }]} />
              </View>
            ) : notesError && !notes && !showArchived && !search ? (
              <LoadError
                message={`Leo Memories didn't load. ${failureReason(notesError)}`}
                onRetry={() => void refetchNotes()}
              />
            ) : null
          }
          ListEmptyComponent={
            threadsError && !threads ? (
              <View style={styles.center}>
                <LoadError
                  message={`Your vault didn't load. ${failureReason(threadsError)}`}
                  onRetry={() => void refetch()}
                />
              </View>
            ) : displayedThreads.length === 0 ? (
              <View style={styles.center}>
                <Feather name="inbox" size={40} color={colors.muted} />
                <Text style={[styles.emptyTitle, { color: colors.mutedForeground }]}>
                  {search ? "No results" : showArchived ? "No archived vaults" : "No vaults yet"}
                </Text>
                {!search && !showArchived && (
                  <TouchableOpacity onPress={handleNewThread} activeOpacity={0.8}>
                    <Text style={[styles.emptyAction, { color: colors.primary }]}>
                      Start a new conversation
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : null
          }
        />
      )}

      <ProfileSwitcher
        visible={profileSwitcherOpen}
        profiles={profiles ?? []}
        activeProfileId={activeProfileId}
        onSelect={(p) => {
          setActiveProfile(p);
          setProfileSwitcherOpen(false);
        }}
        onClose={() => setProfileSwitcherOpen(false)}
        error={profilesError ? failureReason(profilesError) : null}
        onRetry={() => void refetchProfiles()}
        onSignOut={() => void handleSignOut()}
      />

      <ImportSheet
        visible={importSheetOpen}
        onClose={() => {
          setImportSheetOpen(false);
          // Clear the share intent so the hook doesn't re-trigger if the user
          // dismisses the sheet and returns to the vault.
          clearIncoming();
        }}
        preloadedFile={incomingFile}
      />

      {deletionThread && (
        <ThreadDeletionModal
          thread={deletionThread}
          onClose={() => setDeletionThread(null)}
          onScheduled={() => void refetch()}
        />
      )}
    </View>
  );
}

interface ThreadRowProps {
  thread: Thread;
  colors: ReturnType<typeof import("@/hooks/useColors").useColors>;
  onPress: () => void;
  onDelete: () => void;
  onPin: () => void;
}

function ThreadRow({ thread, colors, onPress, onDelete, onPin }: ThreadRowProps) {
  // A native menu: an overlay drawn over the row would be taller than the row,
  // and iOS ignores taps outside the row's own bounds.
  const openMenu = () => {
    Alert.alert(thread.title, undefined, [
      { text: thread.pinned ? "Unpin" : "Pin", onPress: onPin },
      { text: "Delete", style: "destructive", onPress: onDelete },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const ts = thread.lastMessageAt ?? thread.createdAt;
  let timeLabel = "";
  try {
    const d = new Date(ts);
    const now = new Date();
    const diff = now.getTime() - d.getTime();
    if (diff < 60_000) timeLabel = "now";
    else if (diff < 3_600_000) timeLabel = `${Math.floor(diff / 60_000)}m`;
    else if (diff < 86_400_000) timeLabel = `${Math.floor(diff / 3_600_000)}h`;
    else timeLabel = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    timeLabel = "";
  }

  return (
    <TouchableOpacity
      style={[styles.row, { borderBottomColor: colors.border }]}
      onPress={onPress}
      onLongPress={openMenu}
      activeOpacity={0.7}
    >
      <View style={styles.rowMain}>
        <View style={styles.rowTop}>
          <Text style={[styles.rowTitle, { color: colors.foreground }]} numberOfLines={1}>
            {thread.pinned ? "📌 " : ""}{thread.title}
          </Text>
          <Text style={[styles.rowTime, { color: colors.mutedForeground }]}>{timeLabel}</Text>
        </View>
        <Text style={[styles.rowMeta, { color: colors.mutedForeground }]}>
          {thread.messageCount} {thread.messageCount === 1 ? "message" : "messages"} · {thread.model}
        </Text>
      </View>
      <Feather name="chevron-right" size={16} color={colors.muted} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  headerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  profileBtn: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 6,
    flex: 1,
    maxWidth: 200,
  },
  profileEmoji: { fontSize: 16 },
  profileName: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    flex: 1,
  },
  headerActions: { flexDirection: "row", gap: 8 },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 40,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: "Inter_400Regular",
  },
  list: { paddingBottom: 100 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, paddingTop: 60 },
  notesSection: { paddingTop: 8 },
  notesSectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  notesSectionTitle: {
    fontSize: 12,
    fontFamily: "Inter_600SemiBold",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    flex: 1,
  },
  notesSectionCount: { fontSize: 12, fontFamily: "Inter_400Regular" },
  notesFilterControls: { flexDirection: "row", flexWrap: "wrap" },
  notesFilterToggle: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 8,
    paddingHorizontal: 16,
    minHeight: 44,
  },
  notesFilterLabel: { fontSize: 12, fontFamily: "Inter_500Medium" },
  notesEmpty: { paddingHorizontal: 16, paddingVertical: 12, fontSize: 12 },
  noteRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  noteRowMain: { flex: 1, gap: 2 },
  noteRowTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
  noteRowMeta: { fontSize: 12, fontFamily: "Inter_400Regular" },
  notesDivider: { height: 1, marginHorizontal: 16, marginTop: 4, marginBottom: 4, opacity: 0.5 },
  notesLastSynced: {
    fontSize: 11,
    fontFamily: "Inter_400Regular",
    paddingHorizontal: 16,
    paddingBottom: 6,
    opacity: 0.6,
  },
  liveBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: "rgba(34,197,94,0.12)",
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  liveLabel: {
    fontSize: 10,
    fontFamily: "Inter_600SemiBold",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  emptyTitle: { fontSize: 16, fontFamily: "Inter_400Regular" },
  emptyAction: { fontSize: 15, fontFamily: "Inter_600SemiBold" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  rowMain: { flex: 1, gap: 4 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowTitle: { flex: 1, fontSize: 15, fontFamily: "Inter_600SemiBold" },
  rowTime: { fontSize: 12, fontFamily: "Inter_400Regular" },
  rowMeta: { fontSize: 13, fontFamily: "Inter_400Regular" },
  toast: {
    position: "absolute",
    top: 80,
    left: 16,
    right: 16,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    zIndex: 100,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  toastText: {
    fontSize: 14,
    fontFamily: "Inter_600SemiBold",
    color: "#fff",
    textAlign: "center",
  },
});

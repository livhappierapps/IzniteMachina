import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  useGetThread,
  useGetThreadMessages,
  useUpdateThread,
} from "@workspace/api-client-react";
import type { Message } from "@workspace/api-client-react";

import { LoadError } from "@/components/LoadError";
import { checkDeletable, ThreadDeletionModal } from "@/components/ThreadDeletionModal";
import { useChatStream } from "@/hooks/useChatStream";
import { useColors } from "@/hooks/useColors";
import { goBack } from "@/utils/actions";
import { failureReason } from "@/utils/failure-reason";

export default function ThreadRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const threadId = Number(id);
  const colors = useColors();
  const insets = useSafeAreaInsets();

  if (Number.isInteger(threadId) && threadId > 0) {
    return <ChatScreen key={threadId} threadId={threadId} />;
  }
  return (
    <View style={[styles.container, styles.badLink, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <Text style={[styles.title, { color: colors.foreground }]}>This conversation link isn't valid.</Text>
      <TouchableOpacity accessibilityRole="button" onPress={() => router.replace("/(tabs)/vault")}>
        <Text style={[styles.title, { color: colors.primary }]}>Go to your vault</Text>
      </TouchableOpacity>
    </View>
  );
}

/** Oldest first. Imported messages can share a timestamp, so ids break ties. */
function inOrder(messages: Message[]): Message[] {
  return [...messages].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id,
  );
}

function ChatScreen({ threadId }: { threadId: number }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();

  const { data: thread, error: threadError, refetch: refetchThread } = useGetThread(threadId);
  const { data: fetchedMessages, error: messagesError, refetch: refetchMessages } = useGetThreadMessages(threadId);

  const [localMessages, setLocalMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [newTitle, setNewTitle] = useState("");

  const updateThread = useUpdateThread();
  const queryClient = useQueryClient();
  // The vault stays mounted underneath, so tell it when this thread changes.
  const refreshVault = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["/api/threads"] });
  }, [queryClient]);
  const [deleting, setDeleting] = useState(false);
  const renameOpen = useRef(false);

  useEffect(() => {
    if (fetchedMessages) {
      setLocalMessages(inOrder(fetchedMessages));
    }
  }, [fetchedMessages]);

  const onMessageSaved = useCallback(
    (msg: Message) => {
      setLocalMessages((prev) => {
        const ids = new Set(prev.map((m) => m.id));
        return ids.has(msg.id) ? prev : [...prev, msg];
      });
      refetchThread();
    },
    [refetchThread],
  );

  const { streaming, streamingContent, error: streamError, sendMessage, abort } = useChatStream({
    threadId,
    onMessageSaved,
  });

  const handleSend = useCallback(async () => {
    const content = input.trim();
    if (streaming) return;
    if (!content) {
      Alert.alert("Nothing to send", "Type a message first.");
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    const userMsg: Message = {
      id: Date.now(),
      threadId,
      role: "user",
      content,
      isSummary: false,
      createdAt: new Date().toISOString(),
    };
    setLocalMessages((prev) => [...prev, userMsg]);
    setInput("");

    const knownIds = new Set(localMessages.map((m) => m.id));
    const { saved } = await sendMessage(content);
    const { data: latest } = await refetchMessages();
    refreshVault();
    if (saved) return;
    const onServer = latest?.some(
      (m) => m.role === "user" && m.content === content && !knownIds.has(m.id),
    );
    if (onServer) return;
    // It never reached the server: put the text back instead of losing it.
    setLocalMessages((prev) => prev.filter((m) => m.id !== userMsg.id));
    setInput((current) => current || content);
  }, [input, streaming, sendMessage, threadId, refetchMessages, localMessages, refreshVault]);

  const handleDelete = useCallback(() => {
    if (thread && checkDeletable(thread)) setDeleting(true);
  }, [thread]);

  const startRename = useCallback(() => {
    if (!thread) {
      Alert.alert("Can't rename yet", "This conversation hasn't loaded.");
      return;
    }
    if (thread.source === "mcp") {
      Alert.alert("Read-only memory", "Leo memories are synced from Grok. Edit this one in Leo to change it.");
      return;
    }
    setNewTitle(thread.title);
    renameOpen.current = true;
    setRenaming(true);
  }, [thread]);

  // Runs on both submit and blur, so only the first call per edit counts.
  const handleRename = useCallback(async () => {
    if (!renameOpen.current) return;
    renameOpen.current = false;
    const title = newTitle.trim();
    if (!title) {
      setRenaming(false);
      Alert.alert("Title not changed", "A title can't be empty.");
      return;
    }
    if (title === thread?.title) {
      setRenaming(false);
      return;
    }
    try {
      await updateThread.mutateAsync({ threadId, data: { title } });
      refreshVault();
      await refetchThread();
    } catch (err) {
      Alert.alert("Title not changed", failureReason(err));
    } finally {
      setRenaming(false);
    }
  }, [newTitle, thread?.title, updateThread, threadId, refetchThread, refreshVault]);

  const reversedMessages = [...localMessages].reverse();

  const topPad = Platform.OS === "web" ? 67 : insets.top;
  const bottomPad = Platform.OS === "web" ? 34 : insets.bottom;

  const renderMessage = useCallback(
    ({ item }: { item: Message }) => (
      <ChatBubble message={item} colors={colors} />
    ),
    [colors],
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 6, borderBottomColor: colors.border }]}>
        <TouchableOpacity
          onPress={() => { if (streaming) abort(); goBack("/(tabs)/vault"); }}
          style={styles.backBtn}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>

        {renaming ? (
          <TextInput
            style={[styles.titleInput, { color: colors.foreground, borderBottomColor: colors.primary }]}
            value={newTitle}
            onChangeText={setNewTitle}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={handleRename}
            onBlur={handleRename}
          />
        ) : (
          <TouchableOpacity
            style={styles.titleBtn}
            onPress={startRename}
            onLongPress={startRename}
          >
            <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={1}>
              {thread?.title ?? (threadError ? "Conversation unavailable" : "Loading…")}
            </Text>
          </TouchableOpacity>
        )}

        {/* Only show options menu for non-MCP threads */}
        {thread && thread.source !== "mcp" && (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Conversation options"
            onPress={() => {
              Alert.alert(thread.title, undefined, [
                {
                  text: "Rename",
                  onPress: startRename,
                },
                {
                  text: thread.pinned ? "Unpin" : "Pin",
                  onPress: async () => {
                    try {
                      await updateThread.mutateAsync({
                        threadId,
                        data: { pinned: !thread.pinned },
                      });
                      refreshVault();
                      await refetchThread();
                    } catch (err) {
                      Alert.alert(
                        `Couldn't ${thread.pinned ? "unpin" : "pin"} this conversation`,
                        failureReason(err),
                      );
                    }
                  },
                },
                { text: "Delete", style: "destructive", onPress: handleDelete },
                { text: "Cancel", style: "cancel" },
              ]);
            }}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Feather name="more-horizontal" size={22} color={colors.mutedForeground} />
          </TouchableOpacity>
        )}
      </View>

      {/* Leo memory read-only banner — shown for MCP-sourced threads */}
      {thread?.source === "mcp" && (
        <View style={[styles.noteBanner, { backgroundColor: `${colors.primary}14`, borderBottomColor: `${colors.primary}30` }]}>
          <Feather name="zap" size={13} color={colors.primary} />
          <Text style={[styles.noteBannerText, { color: colors.mutedForeground }]}>
            <Text style={{ color: colors.primary, fontFamily: "Inter_600SemiBold" }}>Leo memory</Text>
            {" — synced live from your Grok session. Edit in Leo to update."}
          </Text>
          {/* Live sync dot */}
          <View style={[styles.noteBannerLiveDot, { backgroundColor: "#22c55e" }]} />
        </View>
      )}

      {(threadError && !thread) || (messagesError && !fetchedMessages) ? (
        <LoadError
          message={`This conversation didn't load. ${failureReason(threadError ?? messagesError)}`}
          onRetry={() => { void refetchThread(); void refetchMessages(); }}
        />
      ) : null}

      {/* Messages + Input */}
      <KeyboardAvoidingView
        style={styles.flex}
        behavior="padding"
        keyboardVerticalOffset={0}
      >
        <FlatList
          data={reversedMessages}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderMessage}
          inverted
          contentContainerStyle={styles.messageList}
          showsVerticalScrollIndicator={false}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            streaming ? (
              <StreamingBubble content={streamingContent} colors={colors} />
            ) : streamError ? (
              <View style={[styles.errorBubble, { backgroundColor: `${colors.destructive}22`, borderColor: colors.destructive }]}>
                <Text style={[styles.errorBubbleText, { color: colors.destructive }]}>{streamError}</Text>
              </View>
            ) : null
          }
        />

        {/* Input bar — hidden for MCP notes */}
        {thread?.source !== "mcp" && (
          <View
            style={[
              styles.inputBar,
              {
                backgroundColor: colors.background,
                borderTopColor: colors.border,
                paddingBottom: bottomPad + 8,
              },
            ]}
          >
            <View style={[styles.inputWrap, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <TextInput
                style={[styles.input, { color: colors.foreground }]}
                value={input}
                onChangeText={setInput}
                placeholder="Message…"
                placeholderTextColor={colors.mutedForeground}
                multiline
                maxLength={4000}
              />
              <TouchableOpacity
                style={[
                  styles.sendBtn,
                  { backgroundColor: (input.trim() && !streaming) ? colors.primary : colors.muted },
                ]}
                onPress={streaming ? abort : handleSend}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={streaming ? "Stop reply" : "Send message"}
              >
                {streaming ? (
                  <Feather name="square" size={14} color={colors.foreground} />
                ) : (
                  <Feather
                    name="arrow-up"
                    size={16}
                    color={input.trim() ? colors.primaryForeground : colors.mutedForeground}
                  />
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}
      </KeyboardAvoidingView>

      {deleting && thread && (
        <ThreadDeletionModal thread={thread} onClose={() => setDeleting(false)} />
      )}
    </View>
  );
}

function ChatBubble({
  message,
  colors,
}: {
  message: Message;
  colors: ReturnType<typeof import("@/hooks/useColors").useColors>;
}) {
  const isUser = message.role === "user";
  if (message.role === "system") return null;

  return (
    <View style={[styles.bubbleRow, isUser && styles.bubbleRowUser]}>
      <View
        style={[
          styles.bubble,
          isUser
            ? [styles.bubbleUser, { backgroundColor: colors.primary }]
            : [styles.bubbleAssistant, { backgroundColor: colors.card, borderColor: colors.border }],
        ]}
      >
        <Text
          style={[
            styles.bubbleText,
            { color: isUser ? colors.primaryForeground : colors.foreground },
          ]}
          selectable
        >
          {message.content}
        </Text>
      </View>
    </View>
  );
}

function StreamingBubble({
  content,
  colors,
}: {
  content: string;
  colors: ReturnType<typeof import("@/hooks/useColors").useColors>;
}) {
  return (
    <View style={styles.bubbleRow}>
      <View style={[styles.bubble, styles.bubbleAssistant, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {content ? (
          <Text style={[styles.bubbleText, { color: colors.foreground }]}>{content}</Text>
        ) : (
          <ActivityIndicator size="small" color={colors.primary} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  badLink: { alignItems: "center", justifyContent: "center", gap: 16, paddingHorizontal: 24 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  backBtn: { padding: 2 },
  titleBtn: { flex: 1 },
  title: { fontSize: 16, fontFamily: "Inter_600SemiBold" },
  titleInput: {
    flex: 1,
    fontSize: 16,
    fontFamily: "Inter_600SemiBold",
    borderBottomWidth: 1.5,
    paddingBottom: 2,
  },
  messageList: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12, gap: 4 },
  bubbleRow: {
    flexDirection: "row",
    marginVertical: 3,
    paddingHorizontal: 4,
  },
  bubbleRowUser: { justifyContent: "flex-end" },
  bubble: {
    maxWidth: "82%",
    borderRadius: 16,
    padding: 12,
  },
  bubbleUser: { borderBottomRightRadius: 4 },
  bubbleAssistant: { borderWidth: 1, borderBottomLeftRadius: 4 },
  bubbleText: {
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    lineHeight: 22,
  },
  noteBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  noteBannerText: { fontSize: 12, fontFamily: "Inter_400Regular", flex: 1, lineHeight: 18 },
  noteBannerLiveDot: { width: 7, height: 7, borderRadius: 3.5, flexShrink: 0 },
  errorBubble: {
    marginHorizontal: 16,
    marginVertical: 8,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  errorBubbleText: { fontSize: 14, fontFamily: "Inter_400Regular" },
  inputBar: {
    paddingHorizontal: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  inputWrap: {
    flexDirection: "row",
    alignItems: "flex-end",
    borderRadius: 22,
    borderWidth: 1,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6,
    gap: 8,
  },
  input: {
    flex: 1,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
    maxHeight: 120,
    lineHeight: 20,
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
});

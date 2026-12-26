import { useAuth } from "@clerk/expo";
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

import type { Thread } from "@workspace/api-client-react";

import { useColors } from "@/hooks/useColors";
import { apiOriginOrEmpty } from "@/utils/api-origin";

type DeletableThread = Pick<Thread, "id" | "title" | "createdAt">;

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/** True when the thread may be deleted; otherwise explains the 30-day lock. */
export function checkDeletable(thread: DeletableThread): boolean {
  const ageMs = Date.now() - new Date(thread.createdAt).getTime();
  if (ageMs >= THIRTY_DAYS_MS) return true;
  const daysLeft = Math.ceil((THIRTY_DAYS_MS - ageMs) / (24 * 60 * 60 * 1000));
  Alert.alert(
    "Thread Locked",
    `This conversation is protected for ${daysLeft} more day${daysLeft !== 1 ? "s" : ""}. Threads cannot be deleted within 30 days of creation.`,
    [{ text: "OK" }],
  );
  return false;
}

interface Props {
  thread: DeletableThread;
  onClose: () => void;
  onScheduled?: () => void;
}

/** Protected deletion flow. Mount it to start; the server refuses direct deletes. */
export function ThreadDeletionModal({ thread, onClose, onScheduled }: Props) {
  const colors = useColors();
  const { getToken } = useAuth();
  const domain = apiOriginOrEmpty(process.env.EXPO_PUBLIC_DOMAIN);

  const [deletionStep, setDeletionStep] = useState<"confirming" | "otp" | "keyphrase" | "waiting">("confirming");
  const [deletionRequestId, setDeletionRequestId] = useState<number | null>(null);
  const [deletionOtp, setDeletionOtp] = useState("");
  const [deletionKeyphrase, setDeletionKeyphrase] = useState("");
  const [deletionLoading, setDeletionLoading] = useState(false);
  const [deletionError, setDeletionError] = useState("");

  const handleStartDeletion = useCallback(async () => {
    setDeletionLoading(true);
    setDeletionError("");
    try {
      const token = await getToken();
      const res = await fetch(`${domain}/api/deletion-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ targetType: "thread", targetIds: [thread.id] }),
      });
      const data = (await res.json()) as { id?: number; emailSent?: boolean; error?: string; message?: string };
      if (!res.ok) {
        if (data.error === "two_factor_required") {
          setDeletionError("This conversation can't be deleted: deleting needs two-factor authentication, which isn't on for your account and can't be turned on in this app yet. Nothing was deleted.");
        } else if (data.error === "device_challenge_required") {
          setDeletionError("Trust this phone first: Settings → Trusted Devices → Trust This Device. Then try again.");
        } else if (data.error === "device_trust_misconfigured") {
          setDeletionError("Deleting is unavailable because the server can't send verification emails right now. Nothing was deleted.");
        } else if (data.error === "recency_lock") {
          setDeletionError(data.message ?? "This thread is within the 30-day protection period.");
        } else {
          setDeletionError(data.error ?? "Failed to start deletion request.");
        }
        return;
      }
      if (!data.id) {
        setDeletionError("The server didn't confirm the deletion request. Please try again.");
        return;
      }
      setDeletionRequestId(data.id);
      if (data.emailSent === false) {
        setDeletionError("No email address was found for your account, so a code couldn't be sent. Tap Cancel to stop this request.");
      }
      setDeletionStep("otp");
    } catch {
      setDeletionError("Network error. Please try again.");
    } finally {
      setDeletionLoading(false);
    }
  }, [thread.id, domain, getToken]);

  const handleConfirmOtp = useCallback(async (keyphrase?: string) => {
    if (!deletionRequestId) return;
    if (deletionOtp.length < 6) {
      setDeletionError("Enter the 6-digit code from your email.");
      return;
    }
    setDeletionLoading(true);
    setDeletionError("");
    try {
      const token = await getToken();
      const body: Record<string, string> = { otp: deletionOtp };
      if (keyphrase) body.keyphrase = keyphrase;
      const res = await fetch(`${domain}/api/deletion-requests/${deletionRequestId}/confirm-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        if (data.error === "too_many_attempts") {
          setDeletionError(data.message ?? "Too many wrong codes. Try again in 15 minutes.");
        } else if (data.error === "keyphrase_required") {
          setDeletionStep("keyphrase");
          setDeletionError("");
        } else if (data.error === "invalid_otp") {
          setDeletionError("Incorrect code. Check your email and try again.");
        } else {
          setDeletionError(data.error ?? "OTP verification failed.");
        }
        return;
      }
      setDeletionStep("waiting");
    } catch {
      setDeletionError("Network error. Please try again.");
    } finally {
      setDeletionLoading(false);
    }
  }, [deletionRequestId, deletionOtp, domain, getToken]);

  /**
   * Once a code has been requested the server blocks new deletions until this
   * request is finished or cancelled, so leaving part-way has to cancel it.
   */
  const closeDeletion = useCallback(async () => {
    if (deletionLoading) return;
    if (deletionRequestId && (deletionStep === "otp" || deletionStep === "keyphrase")) {
      setDeletionLoading(true);
      try {
        const token = await getToken();
        const res = await fetch(`${domain}/api/deletion-requests/${deletionRequestId}/cancel`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
        // 404/409: the request is already gone, so there is nothing to cancel.
        if (!res.ok && res.status !== 404 && res.status !== 409) throw new Error("cancel failed");
      } catch {
        Alert.alert(
          "Request not cancelled",
          "The server couldn't be reached. Nothing will be deleted without your code, but new deletions may be refused until this request is cancelled. The email we sent has a cancel link.",
        );
      } finally {
        setDeletionLoading(false);
      }
    }
    onClose();
  }, [deletionLoading, deletionRequestId, deletionStep, domain, getToken, onClose]);

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={() => void closeDeletion()}
    >
      <TouchableOpacity
        style={styles.modalBackdrop}
        activeOpacity={1}
        onPress={() => void closeDeletion()}
      >
        <TouchableOpacity
          style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}
          activeOpacity={1}
        >
          {deletionStep === "confirming" && (
            <>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Delete Conversation?</Text>
              <Text style={[styles.modalBody, { color: colors.mutedForeground }]}>
                "{thread.title}" will be scheduled for deletion after a 24-hour waiting period. A verification code will be sent to your email, and you can cancel at any time during this window.
              </Text>
              {deletionError ? (
                <Text style={[styles.modalError, { color: colors.destructive }]}>{deletionError}</Text>
              ) : null}
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={[styles.modalBtn, { backgroundColor: colors.muted }]}
                  onPress={() => void closeDeletion()}
                  disabled={deletionLoading}
                >
                  <Text style={[styles.modalBtnText, { color: colors.foreground }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalBtn, { backgroundColor: colors.destructive }]}
                  onPress={() => void handleStartDeletion()}
                  disabled={deletionLoading}
                >
                  {deletionLoading ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={[styles.modalBtnText, { color: "#fff" }]}>Start Deletion</Text>
                  )}
                </TouchableOpacity>
              </View>
            </>
          )}

          {deletionStep === "otp" && (
            <>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Enter Verification Code</Text>
              <Text style={[styles.modalBody, { color: colors.mutedForeground }]}>
                A 6-digit code was sent to your email address. Enter it below to confirm the deletion request.
              </Text>
              <TextInput
                style={[styles.otpInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background }]}
                value={deletionOtp}
                onChangeText={setDeletionOtp}
                placeholder="123456"
                placeholderTextColor={colors.mutedForeground}
                keyboardType="number-pad"
                maxLength={6}
                autoFocus
              />
              {deletionError ? (
                <Text style={[styles.modalError, { color: colors.destructive }]}>{deletionError}</Text>
              ) : null}
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={[styles.modalBtn, { backgroundColor: colors.muted }]}
                  onPress={() => void closeDeletion()}
                  disabled={deletionLoading}
                >
                  <Text style={[styles.modalBtnText, { color: colors.foreground }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalBtn, { backgroundColor: colors.destructive, opacity: deletionOtp.length < 6 ? 0.5 : 1 }]}
                  onPress={() => void handleConfirmOtp()}
                  disabled={deletionLoading}
                >
                  {deletionLoading ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={[styles.modalBtnText, { color: "#fff" }]}>Confirm</Text>
                  )}
                </TouchableOpacity>
              </View>
            </>
          )}

          {deletionStep === "keyphrase" && (
            <>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Enter Your Keyphrase</Text>
              <Text style={[styles.modalBody, { color: colors.mutedForeground }]}>
                Your account is protected by a keyphrase. Enter it below to complete verification.
              </Text>
              <TextInput
                style={[styles.otpInput, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.background, fontSize: 16, letterSpacing: 1 }]}
                value={deletionKeyphrase}
                onChangeText={setDeletionKeyphrase}
                placeholder="Your keyphrase"
                placeholderTextColor={colors.mutedForeground}
                secureTextEntry
                autoFocus
              />
              {deletionError ? (
                <Text style={[styles.modalError, { color: colors.destructive }]}>{deletionError}</Text>
              ) : null}
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={[styles.modalBtn, { backgroundColor: colors.muted }]}
                  onPress={() => void closeDeletion()}
                  disabled={deletionLoading}
                >
                  <Text style={[styles.modalBtnText, { color: colors.foreground }]}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalBtn, { backgroundColor: colors.destructive, opacity: deletionKeyphrase.length === 0 ? 0.5 : 1 }]}
                  onPress={() => {
                    if (deletionKeyphrase) void handleConfirmOtp(deletionKeyphrase);
                    else setDeletionError("Enter your keyphrase to continue.");
                  }}
                  disabled={deletionLoading}
                >
                  {deletionLoading ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={[styles.modalBtnText, { color: "#fff" }]}>Verify</Text>
                  )}
                </TouchableOpacity>
              </View>
            </>
          )}

          {deletionStep === "waiting" && (
            <>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>Deletion Scheduled</Text>
              <Text style={[styles.modalBody, { color: colors.mutedForeground }]}>
                Your request is confirmed. You'll receive an email within 24 hours with a link to complete the deletion. To cancel before then, tap the Deletion Pending banner, which appears at the top of the app within a minute.
              </Text>
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={[styles.modalBtn, { backgroundColor: colors.primary }]}
                  onPress={() => { onClose(); onScheduled?.(); }}
                >
                  <Text style={[styles.modalBtnText, { color: colors.primaryForeground }]}>Done</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  modalCard: {
    width: "100%",
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    gap: 16,
  },
  modalTitle: { fontSize: 18, fontFamily: "Inter_700Bold" },
  modalBody: { fontSize: 14, fontFamily: "Inter_400Regular", lineHeight: 20 },
  modalError: { fontSize: 13, fontFamily: "Inter_500Medium" },
  modalActions: { flexDirection: "row", gap: 12, justifyContent: "flex-end" },
  modalBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    minWidth: 80,
    alignItems: "center",
  },
  modalBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
  otpInput: {
    fontSize: 24,
    fontFamily: "Inter_700Bold",
    textAlign: "center",
    letterSpacing: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
  },
});

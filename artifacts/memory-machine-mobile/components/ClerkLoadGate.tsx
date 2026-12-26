import { useAuth, useClerk } from "@clerk/expo";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";

import { useColors } from "@/hooks/useColors";
import { CLERK_LOAD_TIMEOUT_MS, clerkLoadState } from "@/utils/clerk-load-state";

/**
 * Wraps the app inside ClerkProvider. If Clerk fails to load, or hasn't
 * loaded after CLERK_LOAD_TIMEOUT_MS, the screens below would render nothing
 * (they return null while !isLoaded). Instead, cover them with a short
 * message and a Try again button that re-mounts ClerkProvider.
 *
 * If Clerk finishes loading late, the cover disappears on its own.
 */
export function ClerkLoadGate({
  children,
  onRetry,
  retrying,
}: {
  children: React.ReactNode;
  onRetry: () => void;
  retrying: boolean;
}) {
  const { isLoaded } = useAuth();
  // The provider re-renders its consumers whenever Clerk's status changes,
  // so reading clerk.status here stays current.
  const clerk = useClerk();
  const status: string | undefined = clerk?.status;
  const [timedOut, setTimedOut] = useState(false);
  const colors = useColors();

  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), CLERK_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  const state = clerkLoadState({ isLoaded: !!isLoaded, status, timedOut });
  const showCover = state !== "loaded" && (state === "unavailable" || retrying);

  return (
    <View style={styles.fill}>
      {children}
      {showCover ? (
        <View
          style={[styles.cover, { backgroundColor: colors.background }]}
          accessibilityLiveRegion="polite"
        >
          {retrying && state !== "unavailable" ? (
            <>
              <ActivityIndicator color={colors.primary} />
              <Text style={[styles.message, { color: colors.foreground }]}>
                Trying to reach the sign-in service…
              </Text>
            </>
          ) : (
            <>
              <Text style={[styles.title, { color: colors.foreground }]}>
                Can't reach the sign-in service
              </Text>
              <Text style={[styles.message, { color: colors.mutedForeground }]}>
                Memory Machine couldn't connect to sign-in. Check your internet
                connection, then try again.
              </Text>
            </>
          )}
          <TouchableOpacity
            style={[
              styles.button,
              { backgroundColor: colors.primary, opacity: retrying && state !== "unavailable" ? 0.6 : 1 },
            ]}
            onPress={onRetry}
            disabled={retrying && state !== "unavailable"}
            accessibilityRole="button"
            accessibilityState={{ disabled: retrying && state !== "unavailable" }}
            accessibilityHint={
              retrying && state !== "unavailable" ? "Trying to reach the sign-in service" : undefined
            }
            activeOpacity={0.8}
          >
            <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>
              {retrying && state !== "unavailable" ? "Trying again…" : "Try again"}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  cover: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    gap: 14,
  },
  title: { fontSize: 20, fontFamily: "Inter_600SemiBold", textAlign: "center" },
  message: { fontSize: 14, lineHeight: 20, fontFamily: "Inter_400Regular", textAlign: "center" },
  button: { borderRadius: 8, paddingHorizontal: 22, paddingVertical: 12, marginTop: 6 },
  buttonText: { fontSize: 15, fontFamily: "Inter_600SemiBold" },
});

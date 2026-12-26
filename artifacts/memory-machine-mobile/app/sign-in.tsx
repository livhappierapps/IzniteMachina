import { useAuth, useClerk, useSignIn } from "@clerk/expo";
import { Feather } from "@expo/vector-icons";
import { Redirect, router } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OAuthButtons } from "@/components/OAuthButtons";
import { useIncomingShareContext } from "@/contexts/IncomingShareContext";
import { useColors } from "@/hooks/useColors";
import { goBack } from "@/utils/actions";

/** Extra verification Clerk can ask for after the password. */
type CodeMethod = "email_code" | "phone_code" | "totp";
const CODE_METHODS: CodeMethod[] = ["email_code", "totp", "phone_code"];
const CODE_PROMPT: Record<CodeMethod, string> = {
  email_code: "Enter the code we emailed you",
  phone_code: "Enter the code we texted you",
  totp: "Enter the code from your authenticator app",
};

export default function SignInScreen() {
  const { signIn } = useSignIn();
  const { setActive } = useClerk();
  const { isSignedIn } = useAuth();
  const { incomingFile } = useIncomingShareContext();
  const colors = useColors();
  const insets = useSafeAreaInsets();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeMethod, setCodeMethod] = useState<CodeMethod | null>(null);
  const [code, setCode] = useState("");
  const [showPass, setShowPass] = useState(false);
  // Only for arriving here already signed in; a new sign-in navigates itself.
  const [arrivedSignedIn] = useState(!!isSignedIn);

  const topPad = Platform.OS === "web" ? 67 : insets.top;
  const bottomPad = Platform.OS === "web" ? 34 : insets.bottom;

  const finishIfComplete = async (): Promise<boolean> => {
    if (signIn?.status !== "complete" || !signIn.createdSessionId) return false;
    await setActive({ session: signIn.createdSessionId });
    router.replace("/(tabs)/vault");
    return true;
  };

  const sendCode = async (method: CodeMethod): Promise<boolean> => {
    if (!signIn) return false;
    if (method === "totp") return true;
    const { error: sendError } =
      method === "email_code" ? await signIn.mfa.sendEmailCode() : await signIn.mfa.sendPhoneCode();
    if (sendError) setError(sendError.longMessage ?? sendError.message ?? "Couldn't send your code.");
    return !sendError;
  };

  const handleResend = async () => {
    if (loading || !codeMethod) return;
    setError(null);
    setLoading(true);
    try {
      if (await sendCode(codeMethod)) Alert.alert("Code sent", "Use the newest code. Older ones no longer work.");
    } catch {
      setError("Couldn't send your code. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async () => {
    if (loading || !signIn || !codeMethod) return;
    if (code.trim().length < 6) {
      setError("Enter the full 6-digit code.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const params = { code: code.trim() };
      const { error: verifyError } =
        codeMethod === "email_code"
          ? await signIn.mfa.verifyEmailCode(params)
          : codeMethod === "phone_code"
            ? await signIn.mfa.verifyPhoneCode(params)
            : await signIn.mfa.verifyTOTP(params);
      if (verifyError) {
        setError(verifyError.longMessage ?? verifyError.message ?? "That code didn't work.");
        return;
      }
      if (!(await finishIfComplete())) {
        setError("That code was accepted, but sign-in still didn't finish. Go back and sign in again.");
      }
    } catch {
      setError("Couldn't check your code. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleSignIn = async () => {
    if (loading) return;
    if (!email.trim() || !password) {
      setError("Enter your email and password to sign in.");
      return;
    }
    if (!signIn) {
      setError("Sign-in is still starting up. Check your connection and try again in a moment.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const { error: createError } = await signIn.create({
        identifier: email.trim(),
        password,
      });
      if (createError) {
        setError(createError.longMessage ?? createError.message ?? "Sign-in failed.");
        return;
      }
      if (await finishIfComplete()) return;
      if (signIn.status === "needs_client_trust" || signIn.status === "needs_second_factor") {
        const offered = signIn.supportedSecondFactors.map((factor) => factor.strategy as string);
        const method = CODE_METHODS.find((m) => offered.includes(m));
        if (!method) {
          setError("Your account needs a verification step this app doesn't support. Sign in on the Memory Machine website instead.");
          return;
        }
        if (await sendCode(method)) {
          setCode("");
          setCodeMethod(method);
        }
      } else if (signIn.status === "needs_new_password") {
        setError("Your password has to be changed. Reset it on the Memory Machine website, then sign in here.");
      } else {
        setError("This account can't sign in with a password. Try Google or Apple.");
      }
    } catch (err: unknown) {
      const msg =
        (err as { errors?: Array<{ message?: string }> })?.errors?.[0]?.message ??
        "Sign-in failed. Please check your credentials.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  if (arrivedSignedIn && isSignedIn) return <Redirect href="/(tabs)/vault" />;

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <ScrollView
        contentContainerStyle={[styles.inner, { paddingTop: topPad + 24, paddingBottom: bottomPad + 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => {
            if (!codeMethod) return goBack("/");
            setCodeMethod(null);
            setError(null);
          }}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>

        <View style={styles.header}>
          <Text style={[styles.title, { color: colors.foreground }]}>
            {codeMethod ? "Check it's you" : "Welcome back"}
          </Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            {codeMethod ? CODE_PROMPT[codeMethod] : "Sign in to your vault"}
          </Text>
          {incomingFile && !isSignedIn ? (
            <Text accessibilityLiveRegion="polite" style={[styles.subtitle, { color: colors.primary }]}>
              A ZIP is ready to import — sign in to continue.
            </Text>
          ) : null}
        </View>

        {codeMethod ? null : <OAuthButtons />}

        <View style={styles.form}>
          {error ? (
            <View style={[styles.errorBox, { backgroundColor: `${colors.destructive}22`, borderColor: colors.destructive }]}>
              <Text style={[styles.errorText, { color: colors.destructive }]}>{error}</Text>
            </View>
          ) : null}

          {codeMethod ? (
            <>
              <TextInput
                style={[styles.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground }]}
                value={code}
                onChangeText={setCode}
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                accessibilityLabel="Verification code"
                placeholder="123456"
                placeholderTextColor={colors.mutedForeground}
                autoFocus
              />
              <TouchableOpacity
                style={[styles.submitBtn, { backgroundColor: colors.primary }, (loading || code.trim().length < 6) && styles.disabled]}
                onPress={handleVerifyCode}
                activeOpacity={0.8}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator color={colors.primaryForeground} />
                ) : (
                  <Text style={[styles.submitText, { color: colors.primaryForeground }]}>Verify &amp; Sign In</Text>
                )}
              </TouchableOpacity>
              {codeMethod === "totp" ? null : (
                <TouchableOpacity onPress={handleResend} disabled={loading}>
                  <Text style={[styles.switchText, { color: colors.primary }]}>Send a new code</Text>
                </TouchableOpacity>
              )}
            </>
          ) : (
          <>
          <View>
            <Text style={[styles.label, { color: colors.mutedForeground }]}>Email</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.card, borderColor: colors.border, color: colors.foreground }]}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              placeholderTextColor={colors.mutedForeground}
              placeholder="you@example.com"
            />
          </View>

          <View>
            <Text style={[styles.label, { color: colors.mutedForeground }]}>Password</Text>
            <View style={[styles.inputRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <TextInput
                style={[styles.inputInner, { color: colors.foreground }]}
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPass}
                autoComplete="password"
                placeholderTextColor={colors.mutedForeground}
                placeholder="••••••••"
                onSubmitEditing={handleSignIn}
                returnKeyType="go"
              />
              <TouchableOpacity onPress={() => setShowPass((v) => !v)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Feather name={showPass ? "eye-off" : "eye"} size={18} color={colors.mutedForeground} />
              </TouchableOpacity>
            </View>
          </View>

          <TouchableOpacity
            style={[styles.submitBtn, { backgroundColor: colors.primary }, (loading || !email || !password) && styles.disabled]}
            onPress={handleSignIn}
            activeOpacity={0.8}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color={colors.primaryForeground} />
            ) : (
              <Text style={[styles.submitText, { color: colors.primaryForeground }]}>Sign In</Text>
            )}
          </TouchableOpacity>
          </>
          )}
        </View>

        <TouchableOpacity onPress={() => router.replace("/sign-up")}>
          <Text style={[styles.switchText, { color: colors.mutedForeground }]}>
            No account?{" "}
            <Text style={{ color: colors.primary }}>Create one</Text>
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { flexGrow: 1, paddingHorizontal: 24, gap: 32 },
  backBtn: { alignSelf: "flex-start" },
  header: { gap: 6 },
  title: { fontSize: 28, fontFamily: "Inter_700Bold" },
  subtitle: { fontSize: 15, fontFamily: "Inter_400Regular" },
  form: { gap: 16 },
  label: { fontSize: 13, fontFamily: "Inter_500Medium", marginBottom: 6 },
  input: {
    height: 48,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
  },
  inputRow: {
    height: 48,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  inputInner: {
    flex: 1,
    fontSize: 15,
    fontFamily: "Inter_400Regular",
  },
  submitBtn: {
    height: 52,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  disabled: { opacity: 0.6 },
  submitText: { fontSize: 16, fontFamily: "Inter_600SemiBold" },
  errorBox: { borderRadius: 8, borderWidth: 1, padding: 12 },
  errorText: { fontSize: 14, fontFamily: "Inter_400Regular" },
  switchText: { textAlign: "center", fontSize: 14, fontFamily: "Inter_400Regular" },
});

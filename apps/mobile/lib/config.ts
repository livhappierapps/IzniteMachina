/**
 * Public runtime config. EXPO_PUBLIC_* values are inlined at bundle time from
 * the environment (.env.local, eas.json profile env, or EAS env vars).
 */
export const config = {
  apiUrl: (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/+$/, ""),
  clerkPublishableKey: process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "",
} as const;

export const authConfigured = config.clerkPublishableKey.startsWith("pk_");
export const apiConfigured = /^https?:\/\//.test(config.apiUrl);

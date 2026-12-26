/** How long to wait for Clerk before telling the user sign-in can't be reached. */
export const CLERK_LOAD_TIMEOUT_MS = 12_000;

export type ClerkLoadState = "loading" | "loaded" | "unavailable";

/**
 * Decide what the root layout should show while Clerk starts up.
 *
 * - "loaded": Clerk is ready (or running from cache in "degraded" mode).
 * - "unavailable": Clerk reported an error, or it still hasn't loaded after
 *   the timeout. The app would otherwise sit on a blank screen.
 * - "loading": still waiting.
 */
export function clerkLoadState(input: {
  isLoaded: boolean;
  status: string | undefined;
  timedOut: boolean;
}): ClerkLoadState {
  if (input.isLoaded || input.status === "ready" || input.status === "degraded") {
    return "loaded";
  }
  if (input.status === "error" || input.timedOut) {
    return "unavailable";
  }
  return "loading";
}

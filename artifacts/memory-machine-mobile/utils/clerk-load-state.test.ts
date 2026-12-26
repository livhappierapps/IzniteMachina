import assert from "node:assert/strict";
import test from "node:test";
import { CLERK_LOAD_TIMEOUT_MS, clerkLoadState } from "./clerk-load-state";

test("Clerk still loading shows nothing extra", () => {
  assert.equal(clerkLoadState({ isLoaded: false, status: "loading", timedOut: false }), "loading");
  assert.equal(clerkLoadState({ isLoaded: false, status: undefined, timedOut: false }), "loading");
});

test("Clerk failure or timeout shows the can't-reach screen", () => {
  assert.equal(clerkLoadState({ isLoaded: false, status: "error", timedOut: false }), "unavailable");
  assert.equal(clerkLoadState({ isLoaded: false, status: "loading", timedOut: true }), "unavailable");
});

test("Clerk becoming ready always wins, even after a timeout", () => {
  assert.equal(clerkLoadState({ isLoaded: true, status: "loading", timedOut: true }), "loaded");
  assert.equal(clerkLoadState({ isLoaded: false, status: "ready", timedOut: true }), "loaded");
  assert.equal(clerkLoadState({ isLoaded: false, status: "degraded", timedOut: true }), "loaded");
});

test("timeout is about 12 seconds", () => {
  assert.equal(CLERK_LOAD_TIMEOUT_MS, 12_000);
});

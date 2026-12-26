import { defineConfig } from "vitest/config";

const TEST_ENCRYPTION_ROOT_SECRET = "test-encryption-root-secret-for-vitest-only-32ch";

// `test.env` only reaches the test workers. globalSetup runs in this process
// and imports the encryption module, which refuses to load without a secret.
process.env.ENCRYPTION_ROOT_SECRET ??= TEST_ENCRYPTION_ROOT_SECRET;

export default defineConfig({
  test: {
    environment: "node",
    pool: "forks",
    include: ["src/__tests__/**/*.test.ts"],
    globalSetup: ["./src/__tests__/global-setup.ts"],
    globals: false,
    env: {
      ENCRYPTION_ROOT_SECRET: TEST_ENCRYPTION_ROOT_SECRET,
    },
  },
});

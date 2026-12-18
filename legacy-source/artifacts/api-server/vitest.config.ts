import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Test secrets are never committed. They come from the environment or from a
// gitignored .env.test / .env.local file (see .env.example at the repo root).
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");

function loadEnvFile(path: string): void {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, "");
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

for (const dir of [here, repoRoot]) {
  loadEnvFile(resolve(dir, ".env.test"));
  loadEnvFile(resolve(dir, ".env.local"));
}

const testEncryptionSecret = process.env.TEST_ENCRYPTION_SECRET;
if (!testEncryptionSecret || testEncryptionSecret.length < 32) {
  throw new Error(
    "TEST_ENCRYPTION_SECRET must be set to a value of at least 32 characters. " +
      "Copy .env.example to .env.test (gitignored) or export TEST_ENCRYPTION_SECRET before running tests.",
  );
}

const testEnv: Record<string, string> = {
  ENCRYPTION_ROOT_SECRET: testEncryptionSecret,
};
if (process.env.SESSION_SECRET) {
  testEnv.SESSION_SECRET = process.env.SESSION_SECRET;
}

export default defineConfig({
  test: {
    environment: "node",
    pool: "forks",
    include: ["src/__tests__/**/*.test.ts"],
    globals: false,
    env: testEnv,
  },
});

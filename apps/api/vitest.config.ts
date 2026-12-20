import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (p: string) => fileURLToPath(new URL(`../../packages/${p}/src/index.ts`, import.meta.url));
export default defineConfig({
  resolve: { alias: { "@iznite-machina/db": src("db"), "@iznite-machina/import": src("import") } },
  test: { include: ["test/**/*.test.ts"] },
});

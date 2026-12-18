import { createHmac, createCipheriv, createDecipheriv, randomBytes, scryptSync } from "crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// No hardcoded fallback. SESSION_SECRET must come from the environment.
// Outside production, a gitignored .env.local (repo root or current directory)
// is loaded when SESSION_SECRET is not already set. See .env.example.
function loadLocalEnvFile(): void {
  if (process.env.NODE_ENV === "production" || process.env.SESSION_SECRET) return;
  const candidates = [
    resolve(process.cwd(), ".env.local"),
    resolve(process.cwd(), "../../.env.local"),
    resolve(process.cwd(), "../../../.env.local"),
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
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
    return;
  }
}

loadLocalEnvFile();

function readSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error(
      "SESSION_SECRET is not set. Set it in the environment" +
        (process.env.NODE_ENV === "production"
          ? " before starting the server in production."
          : ", or copy .env.example to .env.local (gitignored) for local development."),
    );
  }
  return secret;
}

const SESSION_SECRET = readSessionSecret();

function deriveKey(salt: Buffer): Buffer {
  return scryptSync(SESSION_SECRET, salt, 32);
}

export function encryptText(plaintext: string): string {
  const salt = randomBytes(16);
  const key = deriveKey(salt);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([salt, iv, tag, encrypted]).toString("base64");
}

export function decryptText(encoded: string): string {
  const buf = Buffer.from(encoded, "base64");
  const salt = buf.subarray(0, 16);
  const iv = buf.subarray(16, 28);
  const tag = buf.subarray(28, 44);
  const encrypted = buf.subarray(44);
  const key = deriveKey(salt);
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return decipher.update(encrypted).toString("utf8") + decipher.final("utf8");
}

export function signToken(payload: string): string {
  return createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
}

export function verifySignedToken(payload: string, sig: string): boolean {
  const expected = createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return expected === sig;
}

export function generateOtp(): string {
  const n = Number(randomBytes(3).readUIntBE(0, 3)) % 1000000;
  return n.toString().padStart(6, "0");
}

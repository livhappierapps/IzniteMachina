import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import yazl from "yazl";

export async function tempDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "mm-import-"));
}

export type ZipItem = { name: string; data?: string | Buffer; dir?: boolean };

export async function makeZip(items: ZipItem[]): Promise<Buffer> {
  const zip = new yazl.ZipFile();
  for (const it of items) {
    if (it.dir) zip.addEmptyDirectory(it.name);
    else zip.addBuffer(Buffer.isBuffer(it.data) ? it.data : Buffer.from(it.data ?? ""), it.name, {
      mtime: new Date("2024-05-01T12:00:00Z"),
    });
  }
  zip.end();
  const chunks: Buffer[] = [];
  for await (const c of zip.outputStream) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

export async function writeZip(dir: string, items: ZipItem[], name = "seed.zip"): Promise<string> {
  const file = path.join(dir, name);
  await writeFile(file, await makeZip(items));
  return file;
}

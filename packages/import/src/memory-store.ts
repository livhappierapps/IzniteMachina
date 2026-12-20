import { randomUUID } from "node:crypto";
import type { ImportFileRecord, ImportStore, MemoryInput } from "./types.js";

/** In-memory ImportStore, used by tests and local dry runs. */
export class InMemoryImportStore implements ImportStore {
  readonly memories = new Map<string, MemoryInput & { id: string }>();
  readonly files = new Map<string, ImportFileRecord & { attempts: number }>();

  async upsertMemory(m: MemoryInput) {
    const key = `${m.userId}:${m.sourceSha256}`;
    const existing = this.memories.get(key);
    if (existing) {
      this.memories.set(key, { ...existing, ...m, id: existing.id });
      return { id: existing.id, created: false };
    }
    const id = randomUUID();
    this.memories.set(key, { ...m, id });
    return { id, created: true };
  }

  async upsertImportFile(r: ImportFileRecord) {
    const key = `${r.jobId}:${r.path}`;
    const prev = this.files.get(key);
    this.files.set(key, { ...r, attempts: (prev?.attempts ?? 0) + 1 });
  }
}

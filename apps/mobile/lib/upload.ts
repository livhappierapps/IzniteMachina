import { uploadInChunks, type Client } from "@iznite-machina/api-client";
import { File } from "expo-file-system";

/**
 * Upload a picked zip with the resumable chunk protocol. Reads 4 MB at a time
 * from disk so large archives never sit in memory.
 */
export async function uploadZip(
  client: Client,
  uri: string,
  name: string,
  onProgress: (received: number, total: number) => void,
) {
  const file = new File(uri);
  const total = file.size;
  if (!total) throw new Error("That file is empty.");
  const job = await client.createImport(name, total);
  const handle = file.open();
  try {
    await uploadInChunks({
      client,
      jobId: job.id,
      totalBytes: total,
      onProgress,
      readChunk: async (offset, length) => {
        handle.offset = offset;
        return handle.readBytes(length);
      },
    });
  } finally {
    handle.close();
  }
  return client.completeImport(job.id);
}

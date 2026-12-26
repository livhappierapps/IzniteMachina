/** Generic server text that tells the user nothing. */
const UNHELPFUL = /^(internal server error|error)$/i;
const OFFLINE = "Couldn't reach the server. Check your connection and try again.";

/** Server messages worth showing; machine codes like "recency_lock" are not. */
function readableMessage(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const { message, error } = data as { message?: unknown; error?: unknown };
  for (const value of [message, error]) {
    if (typeof value === "string" && value.trim() && !UNHELPFUL.test(value.trim()) && !/^[a-z0-9]+(_[a-z0-9]+)+$/.test(value)) {
      return value.trim();
    }
  }
  return null;
}

function reasonForStatus(status: number, data: unknown): string {
  if (status === 401) return "Your session has expired. Sign out, sign back in and try again.";
  return readableMessage(data) ?? `The server couldn't do this right now (error ${status}). Try again in a moment.`;
}

/** User-facing reason for an error thrown by fetch or the generated API client. */
export function failureReason(err: unknown): string {
  if (err && typeof err === "object" && "status" in err) {
    const { status, data } = err as { status?: unknown; data?: unknown };
    if (typeof status === "number") return reasonForStatus(status, data);
  }
  return OFFLINE;
}

/** User-facing reason for a fetch response that was not ok. */
export async function responseReason(res: Response): Promise<string> {
  const data: unknown = await res.json().catch(() => null);
  return reasonForStatus(res.status, data);
}

/**
 * The restore endpoint always answers 200 and reports the outcome in its
 * event stream, so success means an explicit done event.
 */
export function restoreSucceeded(eventStream: string): boolean {
  return eventStream.split("\n").some((line) => {
    if (!line.startsWith("data:")) return false;
    try {
      return (JSON.parse(line.slice(5)) as { done?: boolean }).done === true;
    } catch {
      return false;
    }
  });
}

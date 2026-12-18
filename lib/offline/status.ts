export type ConnectionState = "online" | "offline";
export type ReadyState = "ready" | "preparing" | "not-ready";
export type SyncState = "pending" | "synced" | "failed" | "none";

/**
 * The indicator shown to the contractor. Kept as a pure function so it can be tested.
 * - "failed" wins while drafts are still waiting after a failed attempt.
 * - "pending" means drafts are waiting and no failure is recorded.
 * - "synced" means the last attempt finished with nothing waiting.
 */
export function computeStatus(input: {
  online: boolean;
  offlineReadyAt: string | null;
  preparing: boolean;
  pending: number;
  lastOutcome: "synced" | "failed" | "signed-out" | "offline" | "idle" | null;
}): { connection: ConnectionState; ready: ReadyState; sync: SyncState } {
  const connection: ConnectionState = input.online ? "online" : "offline";
  const ready: ReadyState = input.offlineReadyAt ? "ready" : input.preparing || input.online ? "preparing" : "not-ready";
  let sync: SyncState = "none";
  if (input.pending > 0) sync = input.lastOutcome === "failed" ? "failed" : "pending";
  else if (input.lastOutcome === "synced") sync = "synced";
  else if (input.lastOutcome === "failed") sync = "failed";
  return { connection, ready, sync };
}

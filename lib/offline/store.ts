"use client";

import type { Draft } from "@/lib/types";
import type { Customer } from "@/lib/customers";

/**
 * On-phone storage (IndexedDB). Holds a snapshot of the account's settings and
 * customers, and a queue of invoice drafts waiting to upload. Every call is
 * wrapped so a browser without IndexedDB just behaves as if nothing is stored.
 */

const DB_NAME = "voicebill-offline";
const DB_VERSION = 1;
const SNAPSHOT_KEY = "snapshot";

export type Snapshot = {
  userId: string;
  businessName: string;
  hourlyRateCents: number;
  taxRateBps: number;
  customers: Customer[];
  savedAt: string;
};

export type QueuedDraft = { id: string; userId: string; createdAt: string; draft: Draft };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no IndexedDB"));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("queue")) db.createObjectStore("queue", { keyPath: "id" });
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(store: "queue" | "kv", mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = work(tx.objectStore(store));
        tx.oncomplete = () => {
          db.close();
          resolve(req.result as T);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      }),
  );
}

export async function getSnapshot(): Promise<Snapshot | null> {
  try {
    return (await run<Snapshot | undefined>("kv", "readonly", (s) => s.get(SNAPSHOT_KEY))) ?? null;
  } catch {
    return null;
  }
}

/**
 * Saves the account's settings. Pass only the fields that changed; the rest are kept.
 * The read and the write happen in one transaction, so two saves at once can't overwrite each other.
 */
export async function saveSnapshot(patch: Partial<Snapshot>): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      const store = tx.objectStore("kv");
      const get = store.get(SNAPSHOT_KEY);
      get.onsuccess = () => {
        const current = (get.result ?? {}) as Partial<Snapshot>;
        store.put({ ...current, ...patch, savedAt: new Date().toISOString() }, SNAPSHOT_KEY);
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {}
}

export async function listQueue(): Promise<QueuedDraft[]> {
  try {
    const all = await run<QueuedDraft[]>("queue", "readonly", (s) => s.getAll());
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

export async function enqueueDraft(userId: string, draft: Draft): Promise<boolean> {
  try {
    const item: QueuedDraft = { id: crypto.randomUUID(), userId, createdAt: new Date().toISOString(), draft };
    await run("queue", "readwrite", (s) => s.put(item));
    return true;
  } catch {
    return false;
  }
}

export async function removeQueued(id: string): Promise<void> {
  try {
    await run("queue", "readwrite", (s) => s.delete(id));
  } catch {}
}

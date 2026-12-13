"use client";

import { OfflineRepo, memoryBackend, type Backend, type StoreName } from "@/lib/offline/repo";

const DB_NAME = "voicebill-offline";
// v2 replaced the unencrypted v1 stores. v1 was never released, so it is dropped.
const DB_VERSION = 2;

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") return reject(new Error("no IndexedDB"));
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        for (const name of Array.from(d.objectStoreNames)) d.deleteObjectStore(name);
        d.createObjectStore("queue", { keyPath: "id" });
        d.createObjectStore("kv");
      };
      req.onsuccess = () => {
        const d = req.result;
        d.onversionchange = () => {
          d.close();
          dbPromise = null;
        };
        resolve(d);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

function request<T>(store: StoreName, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const tx = d.transaction(store, mode);
        const req = work(tx.objectStore(store));
        tx.oncomplete = () => resolve(req.result as T);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

export const idbBackend: Backend = {
  get: (store, key) => request(store, "readonly", (s) => s.get(key)),
  put: async (store, key, value) => {
    await request(store, "readwrite", (s) => (store === "kv" ? s.put(value, key) : s.put(value)));
  },
  del: async (store, key) => {
    await request(store, "readwrite", (s) => s.delete(key));
  },
  all: (store) => request(store, "readonly", (s) => s.getAll()),
};

let instance: OfflineRepo | null = null;
/** The phone's offline data. Falls back to memory if IndexedDB is unavailable (nothing persists then). */
export function offlineRepo(): OfflineRepo {
  if (!instance) {
    const usable = typeof indexedDB !== "undefined";
    instance = new OfflineRepo(usable ? idbBackend : memoryFallback());
  }
  return instance;
}

let memory: Backend | null = null;
function memoryFallback(): Backend {
  memory ??= memoryBackend();
  return memory;
}

/** Tells the open screens that stored offline data changed. */
export function notifyOfflineChanged(): void {
  window.dispatchEvent(new Event("vbp:offline-changed"));
}

import type { Draft } from "@/lib/types";
import type { Customer } from "@/lib/customers";

/**
 * Offline data for this phone, in one place.
 *
 * Customer details and invoice drafts are encrypted before they are stored
 * (AES-GCM). The key is non-extractable and kept in the same local database, so
 * the stored bytes can't be read as text. This protects copied or exported
 * storage; it does not protect against someone who unlocks the phone and runs
 * the app. Keep the phone locked.
 *
 * The storage engine is pluggable so the same logic runs in the browser (IndexedDB)
 * and in tests (memory).
 */

export type StoreName = "queue" | "kv";

export interface Backend {
  get(store: StoreName, key: string): Promise<unknown>;
  put(store: StoreName, key: string, value: unknown): Promise<void>;
  del(store: StoreName, key: string): Promise<void>;
  all(store: StoreName): Promise<unknown[]>;
}

/**
 * Cached for this account: the rates needed to price offline drafts, and the customer list.
 * The business name is not cached: nothing offline shows or uses it.
 */
export type Settings = {
  userId: string;
  hourlyRateCents: number;
  taxRateBps: number;
  customers: Customer[];
  savedAt: string;
};

/**
 * pending: waiting to upload. sending: an upload is in progress (or was cut off).
 * failed: the server had a temporary problem; it is retried automatically.
 * invalid: the server rejected the draft as wrong; it is NOT retried automatically.
 *          The user corrects it and resubmits it as a new draft.
 */
export type ItemStatus = "pending" | "sending" | "failed" | "invalid";

/** An invoice draft waiting to upload. `owner` is the account that made it. */
export type QueueItem = {
  id: string;
  owner: string;
  /** Sent with every upload attempt. The server returns the same invoice for the same key. */
  requestId: string;
  createdAt: string;
  draft: Draft;
  attempts: number;
  firstAttemptAt: string | null;
  status: ItemStatus;
  lastError: string | null;
};

type Sealed = { iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer };

function stripBusinessName<T extends object>(value: T): T {
  const { businessName: _ignored, ...rest } = value as T & { businessName?: string };
  return rest as T;
}

const KEY_ID = "key";

export function memoryBackend(): Backend {
  const data: Record<StoreName, Map<string, unknown>> = { queue: new Map(), kv: new Map() };
  return {
    async get(store, key) {
      return data[store].get(key);
    },
    async put(store, key, value) {
      data[store].set(key, value);
    },
    async del(store, key) {
      data[store].delete(key);
    },
    async all(store) {
      return [...data[store].values()];
    },
  };
}

async function withLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (locks) return locks.request(name, work) as Promise<T>;
  return work();
}

function randomId(): string {
  return globalThis.crypto.randomUUID();
}

export class OfflineRepo {
  private keyPromise: Promise<CryptoKey> | null = null;

  constructor(private backend: Backend) {}

  /** The encryption key, created once per phone. Creation is locked so two tabs can't create two keys. */
  private key(): Promise<CryptoKey> {
    if (!this.keyPromise) {
      this.keyPromise = withLock("vbp-key", async () => {
        const existing = (await this.backend.get("kv", KEY_ID)) as CryptoKey | undefined;
        if (existing) return existing;
        const created = await globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
        await this.backend.put("kv", KEY_ID, created);
        return created;
      });
      this.keyPromise.catch(() => (this.keyPromise = null));
    }
    return this.keyPromise;
  }

  private async seal(value: unknown): Promise<Sealed> {
    const key = await this.key();
    const iv: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(12));
    globalThis.crypto.getRandomValues(iv);
    const plain = new TextEncoder().encode(JSON.stringify(value));
    const ct = await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
    return { iv, ct };
  }

  private async open<T>(sealed: Sealed): Promise<T> {
    const key = await this.key();
    const plain = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.iv }, key, sealed.ct);
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  }

  // ---- settings (rates, tax, customers) for the signed-in account ----

  async getSettings(): Promise<Settings | null> {
    const sealed = (await this.backend.get("kv", "settings")) as Sealed | undefined;
    if (!sealed) return null;
    try {
      return await this.open<Settings>(sealed);
    } catch {
      return null; // unreadable (e.g. key lost): treat as not set up
    }
  }

  /**
   * Saves settings. If the account changes, the old account's settings are replaced,
   * not merged, so one account's customers never show for another.
   */
  async saveSettings(patch: Partial<Omit<Settings, "savedAt">> & { userId: string }): Promise<void> {
    await withLock("vbp-settings", async () => {
      const current = await this.getSettings();
      const sameAccount = current && current.userId === patch.userId;
      const base: Partial<Settings> = sameAccount ? current! : { customers: [], hourlyRateCents: 0, taxRateBps: 0 };
      const { businessName: _legacyBusinessName, ...kept } = base as Partial<Settings> & { businessName?: string };
      // Strips a business name stored by an earlier version, so no phone keeps it after the next save.
      const next: Settings = {
        ...(kept as Settings),
        ...stripBusinessName(patch),
        customers: patch.customers ?? (kept.customers ?? []),
        savedAt: new Date().toISOString(),
      };
      await this.backend.put("kv", "settings", await this.seal(next));
    });
  }

  /** Removes rates and customers from this phone. Waiting invoices are kept. */
  async clearSettings(): Promise<void> {
    await withLock("vbp-settings", () => this.backend.del("kv", "settings"));
  }

  /** Removes the cached customer names and emails. Rates and waiting invoices are kept. */
  async purgeCustomers(): Promise<void> {
    await withLock("vbp-settings", async () => {
      const current = await this.getSettings();
      if (!current || current.customers.length === 0) return;
      await this.backend.put("kv", "settings", await this.seal({ ...current, customers: [], savedAt: new Date().toISOString() }));
    });
  }

  /**
   * Keeps rates and customers only if they belong to `userId`; otherwise removes them.
   * Passing null (no one signed in) removes them. Waiting invoices are kept.
   * Checked and removed under the same lock as saves, so a just-saved account is never wiped.
   */
  async keepSettingsFor(userId: string | null): Promise<void> {
    await withLock("vbp-settings", async () => {
      const current = await this.getSettings();
      if (current && current.userId !== userId) await this.backend.del("kv", "settings");
    });
  }

  // ---- invoice drafts waiting to upload ----

  async enqueue(owner: string, draft: Draft): Promise<QueueItem> {
    const id = randomId();
    const item: QueueItem = {
      id,
      owner,
      requestId: id,
      createdAt: new Date().toISOString(),
      draft,
      attempts: 0,
      firstAttemptAt: null,
      status: "pending",
      lastError: null,
    };
    await this.writeItem(item);
    return item;
  }

  private async writeItem(item: QueueItem): Promise<void> {
    await this.backend.put("queue", item.id, { id: item.id, ...(await this.seal(item)) });
  }

  async updateItem(item: QueueItem): Promise<void> {
    await this.writeItem(item);
  }

  async removeItem(id: string): Promise<void> {
    await this.backend.del("queue", id);
  }

  async listQueue(owner?: string): Promise<QueueItem[]> {
    const rows = (await this.backend.all("queue")) as (Sealed & { id: string })[];
    const items: QueueItem[] = [];
    for (const row of rows) {
      try {
        items.push(await this.open<QueueItem>(row));
      } catch {
        // A row we can't open is never uploaded and never shown.
      }
    }
    return items
      .filter((i) => owner === undefined || i.owner === owner)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async pendingCount(owner?: string): Promise<number> {
    return (await this.listQueue(owner)).length;
  }

  // ---- small status values (no customer data) ----

  async getStatus<T>(name: string): Promise<T | null> {
    return ((await this.backend.get("kv", "status:" + name)) as T | undefined) ?? null;
  }

  async setStatus(name: string, value: unknown): Promise<void> {
    await this.backend.put("kv", "status:" + name, value);
  }
}

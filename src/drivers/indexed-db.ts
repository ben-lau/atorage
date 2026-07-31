import type { ChangeSignal, Driver, Raw } from '../types';

export interface IndexedDBDriverOptions {
  dbName?: string;
  storeName?: string;
}

interface DbPoolEntry {
  db: IDBDatabase | null;
  holders: Set<object>;
  chain: Promise<unknown>;
}

const pools = new Map<string, DbPoolEntry>();

function getPool(dbName: string): DbPoolEntry {
  let entry = pools.get(dbName);
  if (!entry) {
    entry = { db: null, holders: new Set(), chain: Promise.resolve() };
    pools.set(dbName, entry);
  }
  return entry;
}

function enqueue<T>(dbName: string, task: () => Promise<T>): Promise<T> {
  const pool = getPool(dbName);
  const run = pool.chain.then(task, task);
  pool.chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function openRaw(
  dbName: string,
  version?: number,
  onUpgrade?: (db: IDBDatabase) => void,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request =
      version === undefined ? indexedDB.open(dbName) : indexedDB.open(dbName, version);

    request.onupgradeneeded = () => {
      onUpgrade?.(request.result);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

function attachVersionChange(db: IDBDatabase, dbName: string): void {
  db.onversionchange = () => {
    db.close();
    const pool = pools.get(dbName);
    if (pool && pool.db === db) {
      pool.db = null;
    }
  };
}

async function ensureDb(dbName: string, storeName: string): Promise<IDBDatabase> {
  const pool = getPool(dbName);

  if (pool.db) {
    if (pool.db.objectStoreNames.contains(storeName)) {
      return pool.db;
    }
    pool.db.close();
    pool.db = null;
  }

  let db = await openRaw(dbName, undefined, (upgradeDb) => {
    if (!upgradeDb.objectStoreNames.contains(storeName)) {
      upgradeDb.createObjectStore(storeName);
    }
  });

  if (!db.objectStoreNames.contains(storeName)) {
    const nextVersion = db.version + 1;
    db.close();
    db = await openRaw(dbName, nextVersion, (upgradeDb) => {
      if (!upgradeDb.objectStoreNames.contains(storeName)) {
        upgradeDb.createObjectStore(storeName);
      }
    });
  }

  attachVersionChange(db, dbName);
  pool.db = db;
  return db;
}

interface Subscriber {
  key: string;
  fn: (signal: ChangeSignal) => void;
}

export function indexedDBDriver(options?: IndexedDBDriverOptions): Driver {
  const dbName = options?.dbName ?? 'atorage';
  const storeName = options?.storeName ?? 'kv';
  const holder = {};
  let acquired = false;
  const subscribers = new Set<Subscriber>();

  function emit(signal: ChangeSignal): void {
    for (const sub of subscribers) {
      if (sub.key === signal.key) {
        sub.fn(signal);
      }
    }
  }

  function getDB(): Promise<IDBDatabase> {
    const pool = getPool(dbName);
    if (acquired && pool.db && pool.db.objectStoreNames.contains(storeName)) {
      return Promise.resolve(pool.db);
    }
    return enqueue(dbName, async () => {
      const db = await ensureDb(dbName, storeName);
      if (!acquired) {
        getPool(dbName).holders.add(holder);
        acquired = true;
      }
      return db;
    });
  }

  function tx(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    return getDB().then((db) => {
      const transaction = db.transaction(storeName, mode);
      return transaction.objectStore(storeName);
    });
  }

  function req<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  return {
    name: 'indexedDB',

    available(): boolean {
      return typeof indexedDB !== 'undefined';
    },

    async get(key: string): Promise<Raw | undefined> {
      const store = await tx('readonly');
      const value = await req(store.get(key));
      return value === undefined ? undefined : (value as Raw);
    },

    // §7.1: the self signal is dispatched SYNCHRONOUSLY inside set()'s body,
    // after the put-request await resolves but BEFORE set() itself resolves.
    // For IDB the put is genuinely async (transaction commit spans event
    // loops), so unlike memory/localStorage the signal cannot fire before
    // the first await — but it still fires before set() resolves, which is
    // what the atom's _selfWrites counter relies on (the counter is still
    // > 0 at emit time because set()'s `finally` has not run).
    async set(key: string, raw: Raw): Promise<void> {
      const store = await tx('readwrite');
      await req(store.put(raw, key));
      emit({ key, op: 'set', source: 'self' });
    },

    async del(key: string): Promise<void> {
      const store = await tx('readwrite');
      await req(store.delete(key));
      emit({ key, op: 'del', source: 'self' });
    },

    async has(key: string): Promise<boolean> {
      const store = await tx('readonly');
      const count = await req(store.count(key));
      return count > 0;
    },

    async keys(prefix?: string): Promise<string[]> {
      const store = await tx('readonly');
      const allKeys = await req(store.getAllKeys());
      const stringKeys = allKeys.filter((k): k is string => typeof k === 'string');
      if (prefix === undefined) return stringKeys;
      return stringKeys.filter((k) => k.startsWith(prefix));
    },

    async dispose(): Promise<void> {
      const wasAcquired = acquired;
      acquired = false;
      subscribers.clear();
      await enqueue(dbName, async () => {
        const pool = getPool(dbName);
        if (wasAcquired) {
          pool.holders.delete(holder);
        }
        if (pool.holders.size === 0 && pool.db) {
          pool.db.close();
          pool.db = null;
        }
      });
    },

    subscribe(key: string, fn: (signal: ChangeSignal) => void): () => void {
      const sub: Subscriber = { key, fn };
      subscribers.add(sub);
      return () => {
        subscribers.delete(sub);
      };
    },
  };
}

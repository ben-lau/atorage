import type { ChangeSignal, Driver, Raw } from '../types';

interface Subscriber {
  key: string;
  fn: (signal: ChangeSignal) => void;
}

export function sessionStorageDriver(): Driver {
  const subscribers = new Set<Subscriber>();

  function emit(signal: ChangeSignal): void {
    for (const sub of subscribers) {
      if (sub.key === signal.key) {
        sub.fn(signal);
      }
    }
  }

  function onStorageEvent(event: StorageEvent): void {
    if (event.storageArea !== window.sessionStorage) return;
    if (event.key === null) return;

    const op = event.newValue === null ? 'del' : 'set';
    emit({ key: event.key, op, source: 'external' });
  }

  return {
    name: 'sessionStorage',

    available(): boolean {
      try {
        const key = '__atorage_test__';
        window.sessionStorage.setItem(key, '1');
        window.sessionStorage.removeItem(key);
        return true;
      } catch {
        return false;
      }
    },

    async get(key: string): Promise<Raw | undefined> {
      const raw = window.sessionStorage.getItem(key);
      if (raw === null) return undefined;
      try {
        return JSON.parse(raw) as Raw;
      } catch {
        // corrupt / non-JSON payload — treat as missing rather than throwing.
        return undefined;
      }
    },

    async set(key: string, raw: Raw): Promise<void> {
      window.sessionStorage.setItem(key, JSON.stringify(raw));
      // §7.1: self signal dispatched SYNCHRONOUSLY within the async body,
      // before the returned promise resolves (memory.ts pattern).
      emit({ key, op: 'set', source: 'self' });
    },

    async del(key: string): Promise<void> {
      window.sessionStorage.removeItem(key);
      emit({ key, op: 'del', source: 'self' });
    },

    async has(key: string): Promise<boolean> {
      return window.sessionStorage.getItem(key) !== null;
    },

    async keys(prefix?: string): Promise<string[]> {
      const result: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const key = window.sessionStorage.key(i);
        if (key !== null) {
          if (prefix === undefined || key.startsWith(prefix)) {
            result.push(key);
          }
        }
      }
      return result;
    },

    dispose(): void {
      window.removeEventListener('storage', onStorageEvent);
      subscribers.clear();
    },

    subscribe(key: string, fn: (signal: ChangeSignal) => void): () => void {
      const sub: Subscriber = { key, fn };
      subscribers.add(sub);
      // ensure storage listener is attached (idempotent — addEventListener dedupes identical refs)
      window.addEventListener('storage', onStorageEvent);
      return () => {
        subscribers.delete(sub);
      };
    },
  };
}

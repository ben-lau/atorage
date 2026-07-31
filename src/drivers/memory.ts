import type { ChangeSignal, Driver, Raw } from '../types';

interface Subscriber {
  key: string;
  fn: (signal: ChangeSignal) => void;
}

export function memoryDriver(): Driver {
  const store = new Map<string, Raw>();
  const subscribers = new Set<Subscriber>();

  function emit(signal: ChangeSignal): void {
    for (const sub of subscribers) {
      if (sub.key === signal.key) {
        sub.fn(signal);
      }
    }
  }

  return {
    name: 'memory',

    async get(key: string): Promise<Raw | undefined> {
      return store.get(key);
    },

    async set(key: string, raw: Raw): Promise<void> {
      store.set(key, raw);
      // §7.1: self signal dispatched SYNCHRONOUSLY within the async body,
      // before the returned promise resolves. The atom layer relies on this
      // ordering (its _selfWrites counter is still incremented at this point).
      emit({ key, op: 'set', source: 'self' });
    },

    async del(key: string): Promise<void> {
      store.delete(key);
      emit({ key, op: 'del', source: 'self' });
    },

    async has(key: string): Promise<boolean> {
      return store.has(key);
    },

    async keys(prefix?: string): Promise<string[]> {
      const all = [...store.keys()];
      return prefix ? all.filter((k) => k.startsWith(prefix)) : all;
    },

    available(): boolean {
      return true;
    },

    dispose(): void {
      store.clear();
      subscribers.clear();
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

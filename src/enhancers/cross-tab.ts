import type { Driver, Raw, ChangeSignal } from '../types';
import type { DriverEnhancer } from '../drivers/compose';

interface BcMessage {
  key: string;
  op: 'set' | 'del';
}

export function crossTab(channel: string): DriverEnhancer {
  const enhancer = (driver: Driver): Driver => {
    let bc: BroadcastChannel | null = null;
    const subscribers = new Set<{ key: string; fn: (signal: ChangeSignal) => void }>();

    function ensureChannel(): BroadcastChannel {
      if (!bc) {
        bc = new BroadcastChannel(channel);
        bc.onmessage = (event: MessageEvent) => {
          const msg = event.data as BcMessage;
          if (!msg || typeof msg.key !== 'string') return;
          // Forward as external signal to matching subscribers
          for (const sub of subscribers) {
            if (sub.key === msg.key) {
              sub.fn({ key: msg.key, op: msg.op, source: 'external' });
            }
          }
        };
      }
      return bc;
    }

    function broadcast(msg: BcMessage): void {
      try {
        ensureChannel().postMessage(msg);
      } catch {
        // BroadcastChannel may not be available
      }
    }

    return {
      name: `crossTab(${driver.name})`,

      available() {
        return driver.available?.() ?? true;
      },

      async get(key: string): Promise<Raw | undefined> {
        return driver.get(key);
      },

      async set(key: string, raw: Raw): Promise<void> {
        await driver.set(key, raw);
        broadcast({ key, op: 'set' });
      },

      async del(key: string): Promise<void> {
        await driver.del(key);
        broadcast({ key, op: 'del' });
      },

      async has(key: string): Promise<boolean> {
        return driver.has(key);
      },

      async keys(prefix?: string): Promise<string[]> {
        return driver.keys?.(prefix) ?? [];
      },

      dispose(): void {
        if (bc) {
          bc.close();
          bc = null;
        }
        subscribers.clear();
        driver.dispose?.();
      },

      subscribe(key: string, fn: (signal: ChangeSignal) => void): () => void {
        ensureChannel();
        const sub = { key, fn };
        subscribers.add(sub);

        // Also subscribe to underlying driver (for self signals)
        const driverUnsub = driver.subscribe?.(key, fn);

        return () => {
          subscribers.delete(sub);
          driverUnsub?.();
        };
      },
    };
  };
  // DriverEnhancer = callable + layer。Object.assign 给函数对象挂 layer 属性。
  return Object.assign(enhancer, { layer: 'signal-source' as const });
}

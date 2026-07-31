import type { Driver, Raw } from '../types';
import type { DriverEnhancer } from '../drivers/compose';

export interface RetryOptions {
  attempts?: number; // default 3
  delay?: number; // ms between retries, default 100 (exponential backoff applied)
}

export function retry(options?: RetryOptions): DriverEnhancer {
  const maxAttempts = options?.attempts ?? 3;
  const baseDelay = options?.delay ?? 100;

  async function withRetry<T>(fn: () => Promise<T>, op: string): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts - 1) {
          const delay = baseDelay * Math.pow(2, attempt);
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(`retry exhausted for ${op}: ${String(lastError)}`);
  }

  const enhancer = (driver: Driver): Driver => ({
    name: `retry(${driver.name})`,

    available() {
      return driver.available?.() ?? true;
    },

    async get(key: string): Promise<Raw | undefined> {
      return withRetry(() => driver.get(key), 'get');
    },

    async set(key: string, raw: Raw): Promise<void> {
      return withRetry(() => driver.set(key, raw), 'set');
    },

    async del(key: string): Promise<void> {
      return withRetry(() => driver.del(key), 'del');
    },

    async has(key: string): Promise<boolean> {
      return withRetry(() => driver.has(key), 'has');
    },

    async keys(prefix?: string): Promise<string[]> {
      return driver.keys?.(prefix) ?? [];
    },

    dispose() {
      driver.dispose?.();
    },

    subscribe: driver.subscribe?.bind(driver),
  });
  // DriverEnhancer = callable + layer。Object.assign 给函数对象挂 layer 属性。
  return Object.assign(enhancer, { layer: 'transform' as const });
}

import type { Driver, Raw, ChangeSignal } from '../types';
import type { DriverEnhancer } from '../drivers/compose';

export function cache(): DriverEnhancer {
  const enhancer = (driver: Driver): Driver => {
    const cacheMap = new Map<string, Raw | undefined>();
    const cachedKeys = new Set<string>();
    const unsubs = new Map<string, () => void>();
    const selfUnsubs = new Map<string, () => void>();

    function ensureSub(key: string): void {
      if (unsubs.has(key)) return;

      const unsub = driver.subscribe?.(key, () => {
        // 外部写入导致失效
        cacheMap.delete(key);
        cachedKeys.delete(key);
        unsub?.();
        unsubs.delete(key);
      });
      if (unsub) {
        unsubs.set(key, unsub);
      }
    }

    return {
      name: `cache(${driver.name})`,

      available() {
        return driver.available?.() ?? true;
      },

      async get(key: string): Promise<Raw | undefined> {
        if (cachedKeys.has(key)) {
          return cacheMap.get(key);
        }
        const value = await driver.get(key);
        cacheMap.set(key, value);
        cachedKeys.add(key);
        // 读取后自动订阅，以便底层 driver 外部写入时被动失效
        ensureSub(key);
        return value;
      },

      async set(key: string, raw: Raw): Promise<void> {
        // 先更新缓存，再写入底层 driver
        cacheMap.set(key, raw);
        cachedKeys.add(key);
        await driver.set(key, raw);
        // 写入后再订阅 —— 此次自己的写入信号不影响缓存值
        ensureSub(key);
      },

      async del(key: string): Promise<void> {
        cacheMap.set(key, undefined);
        cachedKeys.add(key);
        await driver.del(key);
        ensureSub(key);
      },

      async has(key: string): Promise<boolean> {
        if (cachedKeys.has(key)) {
          return cacheMap.get(key) !== undefined;
        }
        return driver.has(key);
      },

      async keys(prefix?: string): Promise<string[]> {
        return driver.keys?.(prefix) ?? [];
      },

      dispose() {
        for (const unsub of unsubs.values()) unsub();
        for (const unsub of selfUnsubs.values()) unsub();
        unsubs.clear();
        selfUnsubs.clear();
        cacheMap.clear();
        cachedKeys.clear();
        driver.dispose?.();
      },

      subscribe(key: string, fn: (signal: ChangeSignal) => void): () => void {
        const selfUnsub = driver.subscribe?.(key, (signal) => {
          // 收到任何信号都失效缓存
          cacheMap.delete(key);
          cachedKeys.delete(key);
          fn(signal);
        });
        if (selfUnsub) {
          selfUnsubs.set(key, selfUnsub);
        }
        return () => {
          selfUnsub?.();
          selfUnsubs.delete(key);
        };
      },
    };
  };
  // DriverEnhancer = callable + layer。Object.assign 给函数对象挂 layer 属性。
  return Object.assign(enhancer, { layer: 'short-circuit' as const });
}

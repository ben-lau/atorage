import type { Driver, Raw } from '../types';

export interface SnapshotOptions {
  driver: Driver;
  prefix?: string;
}

export async function snapshot(options: SnapshotOptions): Promise<Record<string, Raw>> {
  const keys = (await options.driver.keys?.(options.prefix)) ?? [];
  const result: Record<string, Raw> = {};
  for (const key of keys) {
    const raw = await options.driver.get(key);
    if (raw !== undefined) {
      result[key] = raw;
    }
  }
  return result;
}

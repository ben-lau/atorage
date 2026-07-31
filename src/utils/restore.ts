import type { Driver, Raw } from '../types';

export interface RestoreOptions {
  driver: Driver;
}

export async function restore(data: Record<string, Raw>, options: RestoreOptions): Promise<void> {
  const entries = Object.entries(data);
  if (entries.length === 0) return;
  for (const [key, raw] of entries) {
    await options.driver.set(key, raw);
  }
}

import type { Driver, Raw } from '../types';

export const raw = {
  async get(driver: Driver, key: string): Promise<Raw | undefined> {
    return driver.get(key);
  },

  async set(driver: Driver, key: string, raw: Raw): Promise<void> {
    return driver.set(key, raw);
  },

  async del(driver: Driver, key: string): Promise<void> {
    return driver.del(key);
  },
};

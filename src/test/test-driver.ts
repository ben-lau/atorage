import type { Driver, Raw } from '../types';

export function testDriver(name: string, createDriver: () => Driver | Promise<Driver>): void {
  describe(`Driver conformance: ${name}`, () => {
    let driver: Driver;

    beforeEach(async () => {
      driver = await createDriver();
    });

    afterEach(async () => {
      driver.dispose?.();
    });

    it('get returns undefined for missing key', async () => {
      expect(await driver.get('nonexistent')).toBeUndefined();
    });

    it('set and get round-trip with Raw envelope', async () => {
      const raw: Raw = { $v: { hello: 'world' } };
      await driver.set('key1', raw);
      expect(await driver.get('key1')).toEqual(raw);
    });

    it('has returns false for missing, true for existing', async () => {
      expect(await driver.has('key1')).toBe(false);
      await driver.set('key1', { $v: 'value' });
      expect(await driver.has('key1')).toBe(true);
    });

    it('del removes the key', async () => {
      await driver.set('key1', { $v: 'value' });
      await driver.del('key1');
      expect(await driver.get('key1')).toBeUndefined();
      expect(await driver.has('key1')).toBe(false);
    });

    it('keys returns all keys', async () => {
      await driver.set('a', { $v: 1 });
      await driver.set('b', { $v: 2 });
      const keys = await driver.keys!();
      expect(keys).toContain('a');
      expect(keys).toContain('b');
    });

    it('keys with prefix filters correctly', async () => {
      await driver.set('prefix:a', { $v: 1 });
      await driver.set('prefix:b', { $v: 2 });
      await driver.set('other:c', { $v: 3 });
      const keys = await driver.keys!('prefix:');
      expect(keys).toContain('prefix:a');
      expect(keys).toContain('prefix:b');
      expect(keys).not.toContain('other:c');
    });

    it('overwrite existing key', async () => {
      await driver.set('key1', { $v: 'old' });
      await driver.set('key1', { $v: 'new' });
      expect(await driver.get('key1')).toEqual({ $v: 'new' });
    });

    // spec §7.1: driver must synchronously dispatch the source:'self' signal
    // before the corresponding set()/del() resolves.
    it('set dispatches self signal synchronously before resolve', async () => {
      if (!driver.subscribe) return; // skip for drivers without subscribe
      let signalReceived = false;
      const unsub = driver.subscribe('sync-test', () => {
        signalReceived = true;
      });
      await driver.set('sync-test', { $v: 'data' });
      // signal must have been received BEFORE set resolved (synchronously)
      expect(signalReceived).toBe(true);
      unsub();
    });

    it('del dispatches self signal synchronously before resolve', async () => {
      if (!driver.subscribe) return; // skip for drivers without subscribe
      await driver.set('sync-del', { $v: 'data' });
      let signalReceived = false;
      const unsub = driver.subscribe('sync-del', () => {
        signalReceived = true;
      });
      await driver.del('sync-del');
      expect(signalReceived).toBe(true);
      unsub();
    });
  });
}

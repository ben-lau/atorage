import { describe, test, expect, vi } from 'vitest';
import { logger } from '../../src/plugins/logger';
import { atom } from '../../src/atom';
import { withDriver, withPlugins } from '../../src/modifiers';
import { memoryDriver } from '../../src/drivers/memory';
import { validate } from '../../src/plugins/validate';

describe('logger plugin', () => {
  test('logs set operations', async () => {
    const logs: string[] = [];
    const a = atom<string>(
      'mykey',
      withDriver(memoryDriver()),
      withPlugins(logger<string>({ log: (m) => logs.push(m) })),
    );

    await a.set('hello');

    expect(logs.some((l) => l.includes('set') && l.includes('mykey'))).toBe(true);
    a.dispose();
  });

  test('logs get operations', async () => {
    const logs: string[] = [];
    const a = atom<string>(
      'mykey',
      withDriver(memoryDriver()),
      withPlugins(logger<string>({ log: (m) => logs.push(m) })),
    );

    await a.set('hello');
    logs.length = 0;
    await a.get();

    expect(logs.some((l) => l.includes('get') && l.includes('mykey'))).toBe(true);
    a.dispose();
  });

  test('logs del operations', async () => {
    const logs: string[] = [];
    const a = atom<string>(
      'mykey',
      withDriver(memoryDriver()),
      withPlugins(logger<string>({ log: (m) => logs.push(m) })),
    );

    await a.set('hello');
    logs.length = 0;
    await a.del();

    expect(logs.some((l) => l.includes('del') && l.includes('mykey'))).toBe(true);
    a.dispose();
  });

  test('logs errors via onError', async () => {
    const logs: string[] = [];
    const d = memoryDriver();

    // Write data to driver that validate will reject on read
    await d.set('badkey', { $v: null });

    // Create atom with validate that rejects null values
    const a = atom<unknown>(
      'badkey',
      withDriver(d),
      withPlugins(logger({ log: (m) => logs.push(m) })),
      withPlugins(
        validate((v) => {
          if (v === null) throw new Error('null-value');
        }),
      ),
    );

    await a.get();
    expect(logs.some((l) => l.includes('error') && l.includes('badkey'))).toBe(true);
    a.dispose();
  });

  test('passes through reads without modifying value', async () => {
    const a = atom<string>('mykey', withDriver(memoryDriver()), withPlugins(logger<string>()));

    await a.set('hello');
    expect(await a.get()).toBe('hello');
    a.dispose();
  });

  test('defaults to console.log when no log option provided', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const a = atom<string>('mykey', withDriver(memoryDriver()), withPlugins(logger<string>()));

    await a.set('hello');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    a.dispose();
  });
});

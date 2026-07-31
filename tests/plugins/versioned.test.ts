import { describe, test, expect } from 'vitest';
import { versioned } from '../../src/plugins/versioned';
import type { VersionedConfig } from '../../src/plugins/versioned';
import { atom } from '../../src/atom';
import { withDriver, withPlugins } from '../../src/modifiers';
import { memoryDriver } from '../../src/drivers/memory';

describe('versioned plugin', () => {
  test('stores current version on write', async () => {
    const d = memoryDriver();
    const config: VersionedConfig = { current: 2, migrate: {} };
    const a = atom<Record<string, string>>('k', withDriver(d), withPlugins(versioned(config)));
    await a.set({ name: 'alice' });

    const raw = await d.get('k');
    expect(raw?.$m?.versioned?.ver).toBe(2);
    a.dispose();
  });

  test('migrates old version on read', async () => {
    const config: VersionedConfig = {
      current: 2,
      migrate: {
        1: (data: unknown) => ({ ...(data as Record<string, unknown>), added: 'field' }),
      },
    };
    const d = memoryDriver();
    // Write v1 data directly
    await d.set('k', { $v: { name: 'alice' }, $m: { versioned: { ver: 1 } } });

    const a = atom<Record<string, unknown>>('k', withDriver(d), withPlugins(versioned(config)));
    const result = await a.get();
    expect(result).toEqual({ name: 'alice', added: 'field' });
    a.dispose();
  });

  test('throws on newer version (downgrade)', async () => {
    const config: VersionedConfig = { current: 1, migrate: {} };
    const d = memoryDriver();
    await d.set('k', { $v: 'data', $m: { versioned: { ver: 3 } } });

    const a = atom<string>('k', withDriver(d), withPlugins(versioned(config)));
    await expect(a.get()).rejects.toThrow('Downgrade is not supported');
    a.dispose();
  });

  test('chains multiple migrations', async () => {
    const config: VersionedConfig = {
      current: 3,
      migrate: {
        1: (data: unknown) => ({ ...(data as Record<string, unknown>), v2: true }),
        2: (data: unknown) => ({ ...(data as Record<string, unknown>), v3: true }),
      },
    };
    const d = memoryDriver();
    await d.set('k', { $v: { original: true }, $m: { versioned: { ver: 1 } } });

    const a = atom<Record<string, unknown>>('k', withDriver(d), withPlugins(versioned(config)));
    const result = await a.get();
    expect(result).toEqual({ original: true, v2: true, v3: true });
    a.dispose();
  });

  test('persistMigration writes back migrated value', async () => {
    const config: VersionedConfig = {
      current: 2,
      migrate: { 1: (data: unknown) => ({ ...(data as Record<string, unknown>), migrated: true }) },
    };
    const d = memoryDriver();
    await d.set('k', { $v: { name: 'alice' }, $m: { versioned: { ver: 1 } } });

    const a = atom<Record<string, unknown>>(
      'k',
      withDriver(d),
      withPlugins(versioned(config, { persistMigration: true })),
    );
    await a.get(); // triggers migration + writeSelf (fire-and-forget)

    // writeSelf is fire-and-forget via setTimeout(0); wait for it.
    await new Promise((r) => setTimeout(r, 0));

    const raw = await d.get('k');
    expect(raw?.$m?.versioned?.ver).toBe(2);
    expect(raw?.$v).toEqual({ name: 'alice', migrated: true });
    a.dispose();
  });

  test('missing migration throws', async () => {
    const config: VersionedConfig = { current: 2, migrate: {} };
    const d = memoryDriver();
    await d.set('k', { $v: 'data', $m: { versioned: { ver: 1 } } });

    const a = atom<string>('k', withDriver(d), withPlugins(versioned(config)));
    await expect(a.get()).rejects.toThrow('Missing migration');
    a.dispose();
  });

  test('no migration needed when already current', async () => {
    const config: VersionedConfig = { current: 1, migrate: {} };
    const d = memoryDriver();
    await d.set('k', { $v: { name: 'alice' }, $m: { versioned: { ver: 1 } } });

    const a = atom<Record<string, string>>('k', withDriver(d), withPlugins(versioned(config)));
    const result = await a.get();
    expect(result).toEqual({ name: 'alice' });
    a.dispose();
  });

  test('no version meta means version 0 (migrate from scratch)', async () => {
    const config: VersionedConfig = {
      current: 1,
      migrate: {
        0: (data: unknown) => ({ ...(data as Record<string, unknown>), upToV1: true }),
      },
    };
    const d = memoryDriver();
    await d.set('k', { $v: { raw: true } });

    const a = atom<Record<string, unknown>>('k', withDriver(d), withPlugins(versioned(config)));
    const result = await a.get();
    expect(result).toEqual({ raw: true, upToV1: true });
    a.dispose();
  });
});

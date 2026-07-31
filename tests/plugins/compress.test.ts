import { describe, test, expect } from 'vitest';
import { compress } from '../../src/plugins/compress';
import type { CompressOptions } from '../../src/plugins/compress';
import { atom } from '../../src/atom';
import { withDriver, withPlugins } from '../../src/modifiers';
import { memoryDriver } from '../../src/drivers/memory';

const prefixCompress: CompressOptions = {
  compress: (data: string) => `Z:${data}`,
  decompress: (data: string) => (data.startsWith('Z:') ? data.slice(2) : data),
};

describe('compress plugin', () => {
  test('transforms value on write', async () => {
    const d = memoryDriver();
    const a = atom<Record<string, string>>(
      'k',
      withDriver(d),
      withPlugins(compress(prefixCompress)),
    );
    await a.set({ data: 'hello' });

    const raw = await d.get('k');
    expect(raw?.$m?.compress?.cmp).toBe(1);
    expect(typeof raw?.$v).toBe('string');
    expect(raw?.$v).toBe('Z:{"data":"hello"}');
    a.dispose();
  });

  test('decompresses on read', async () => {
    const a = atom<Record<string, string>>(
      'k',
      withDriver(memoryDriver()),
      withPlugins(compress(prefixCompress)),
    );
    await a.set({ data: 'hello' });
    expect(await a.get()).toEqual({ data: 'hello' });
    a.dispose();
  });

  test('round-trip preserves value', async () => {
    const a = atom<{ nested: { arr: number[] }; str: string }>(
      'k',
      withDriver(memoryDriver()),
      withPlugins(compress(prefixCompress)),
    );
    const original = { nested: { arr: [1, 2, 3] }, str: 'hello' };
    await a.set(original);
    expect(await a.get()).toEqual(original);
    a.dispose();
  });

  test('handles decompress failure gracefully', async () => {
    const d = memoryDriver();
    // Write compressed data that can't be decompressed
    await d.set('k', { $v: 'garbage', $m: { compress: { cmp: 1 } } });

    const a = atom<string>('k', withDriver(d), withPlugins(compress<string>(prefixCompress)));
    const errorListener = vi.fn();
    a.addEventListener('error', errorListener);

    // decompress('garbage') = 'garbage', JSON.parse('garbage') throws
    expect(await a.get()).toBeUndefined();
    expect(errorListener).toHaveBeenCalled();
    a.dispose();
  });

  test('does not decompress uncompressed data (no meta)', async () => {
    const d = memoryDriver();
    await d.set('k', { $v: 'plain-data' });

    const a = atom<string>('k', withDriver(d), withPlugins(compress<string>(prefixCompress)));
    expect(await a.get()).toBe('plain-data');
    a.dispose();
  });

  test('does not decompress data when cmp flag is not 1', async () => {
    const d = memoryDriver();
    await d.set('k', { $v: 'some-value', $m: { compress: {} } });

    const a = atom<string>('k', withDriver(d), withPlugins(compress<string>(prefixCompress)));
    expect(await a.get()).toBe('some-value');
    a.dispose();
  });

  test('handles undefined raw value', async () => {
    const d = memoryDriver();
    await d.set('k', { $v: undefined, $m: { compress: { cmp: 1 } } });

    const a = atom<unknown>('k', withDriver(d), withPlugins(compress(prefixCompress)));
    expect(await a.get()).toBeUndefined();
    a.dispose();
  });
});

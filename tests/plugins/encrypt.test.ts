import { describe, test, expect, vi } from 'vitest';
import { encrypt } from '../../src/plugins/encrypt';
import type { EncryptOptions } from '../../src/plugins/encrypt';
import { atom } from '../../src/atom';
import { withDriver, withPlugins } from '../../src/modifiers';
import { memoryDriver } from '../../src/drivers/memory';

const reverseEncryptor: EncryptOptions = {
  encrypt: (data: string) => data.split('').reverse().join(''),
  decrypt: (data: string) => data.split('').reverse().join(''),
};

describe('encrypt plugin', () => {
  test('transforms value on write', async () => {
    const d = memoryDriver();
    const a = atom<Record<string, string>>(
      'k',
      withDriver(d),
      withPlugins(encrypt(reverseEncryptor)),
    );
    await a.set({ secret: 'data' });

    const raw = await d.get('k');
    // value should be encrypted (reversed JSON string)
    expect(raw?.$v).not.toEqual({ secret: 'data' });
    expect(raw?.$m?.encrypt?.enc).toBe(1);
    expect(typeof raw?.$v).toBe('string');
    a.dispose();
  });

  test('decrypts value on read', async () => {
    const a = atom<Record<string, string>>(
      'k',
      withDriver(memoryDriver()),
      withPlugins(encrypt(reverseEncryptor)),
    );
    await a.set({ secret: 'data' });
    expect(await a.get()).toEqual({ secret: 'data' });
    a.dispose();
  });

  test('round-trip preserves value', async () => {
    const a = atom<{ nested: { arr: number[] }; str: string }>(
      'k',
      withDriver(memoryDriver()),
      withPlugins(encrypt(reverseEncryptor)),
    );
    const original = { nested: { arr: [1, 2, 3] }, str: 'hello' };
    await a.set(original);
    expect(await a.get()).toEqual(original);
    a.dispose();
  });

  test('handles decrypt failure gracefully', async () => {
    const d = memoryDriver();
    // Write encrypted data that can't be decrypted
    await d.set('k', { $v: 'garbage', $m: { encrypt: { enc: 1 } } });

    const a = atom<string>('k', withDriver(d), withPlugins(encrypt<string>(reverseEncryptor)));
    const errorListener = vi.fn();
    a.addEventListener('error', errorListener);

    // decrypt('garbage') = 'egabrag', JSON.parse('egabrag') throws
    expect(await a.get()).toBeUndefined();
    expect(errorListener).toHaveBeenCalled();
    a.dispose();
  });

  test('does not decrypt unencrypted data (no meta)', async () => {
    const d = memoryDriver();
    await d.set('k', { $v: 'plain-data' });

    const a = atom<string>('k', withDriver(d), withPlugins(encrypt<string>(reverseEncryptor)));
    // No enc meta so returned as-is
    expect(await a.get()).toBe('plain-data');
    a.dispose();
  });

  test('does not decrypt data when enc flag is not 1', async () => {
    const d = memoryDriver();
    await d.set('k', { $v: 'some-value', $m: { encrypt: {} } });

    const a = atom<string>('k', withDriver(d), withPlugins(encrypt<string>(reverseEncryptor)));
    // enc !== 1, so passed through
    expect(await a.get()).toBe('some-value');
    a.dispose();
  });

  test('handles undefined raw value', async () => {
    const d = memoryDriver();
    // Store encrypted-form with undefined value
    await d.set('k', { $v: undefined, $m: { encrypt: { enc: 1 } } });

    const a = atom<unknown>('k', withDriver(d), withPlugins(encrypt(reverseEncryptor)));
    expect(await a.get()).toBeUndefined();
    a.dispose();
  });
});

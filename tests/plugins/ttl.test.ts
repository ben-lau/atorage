import { describe, test, expect, vi } from 'vitest';
import { ttl } from '../../src/plugins/ttl';
import { atom } from '../../src/atom';
import { withDriver, withPlugins } from '../../src/modifiers';
import { memoryDriver } from '../../src/drivers/memory';
import type { Atom } from '../../src/types';

function createTtlAtom<T>(
  key: string,
  duration: number,
  options?: Parameters<typeof ttl>[1],
): Atom<T> {
  return atom<T>(key, withDriver(memoryDriver()), withPlugins(ttl<T>(duration, options)));
}

describe('ttl plugin', () => {
  test('stores expiry in meta on write', async () => {
    const d = memoryDriver();
    const a = atom<string>('k', withDriver(d), withPlugins(ttl<string>(1000)));
    await a.set('hello');

    const raw = await d.get('k');
    expect(raw?.$m?.ttl).toBeDefined();
    expect(typeof raw?.$m?.ttl?.exp).toBe('number');
    a.dispose();
  });

  test('returns value before expiry', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    vi.setSystemTime(now);

    const a = createTtlAtom<string>('k', 1000);
    await a.set('hello');
    vi.setSystemTime(now + 500);

    expect(await a.get()).toBe('hello');
    a.dispose();
    vi.useRealTimers();
  });

  test('returns undefined after expiry (lazy, no event by default)', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    vi.setSystemTime(now);

    const a = createTtlAtom<string>('k', 1000);
    await a.set('hello');

    const changeListener = vi.fn();
    const deleteListener = vi.fn();
    a.addEventListener('change', changeListener);
    a.addEventListener('delete', deleteListener);

    vi.setSystemTime(now + 1001);
    expect(await a.get()).toBeUndefined();

    // lazy — no events fired on get
    expect(changeListener).not.toHaveBeenCalled();
    expect(deleteListener).not.toHaveBeenCalled();
    a.dispose();
    vi.useRealTimers();
  });

  test('deleteOnExpire triggers del and fires delete event', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    vi.setSystemTime(now);

    const a = createTtlAtom<string>('k', 1000, { deleteOnExpire: true });
    await a.set('hello');

    const deleteListener = vi.fn();
    a.addEventListener('delete', deleteListener);

    vi.setSystemTime(now + 1001);
    await a.get(); // triggers expiry → deleteSelf (fire-and-forget) → atom schedules del

    // Wait for the fire-and-forget del to complete (scheduled via setTimeout(0)).
    await vi.runAllTimersAsync();
    expect(deleteListener).toHaveBeenCalled();
    a.dispose();
    vi.useRealTimers();
  });

  test('returns raw value when no meta present (never written)', async () => {
    const a = createTtlAtom<string>('k', 1000);
    expect(await a.get()).toBeUndefined();
    a.dispose();
  });

  test('returns value when meta has no exp field', async () => {
    const d = memoryDriver();
    // Manually store a value without ttl meta
    await d.set('k', { $v: 'hello', $m: { ttl: {} } });

    const a = atom<string>('k', withDriver(d), withPlugins(ttl<string>(1000)));
    expect(await a.get()).toBe('hello');
    a.dispose();
  });

  test('passes through non-expired value unchanged', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    vi.setSystemTime(now);

    const a = createTtlAtom<string>('k', 1000);
    await a.set('hello');
    vi.setSystemTime(now + 999); // just before expiry

    expect(await a.get()).toBe('hello');
    a.dispose();
    vi.useRealTimers();
  });

  test('deleteOnExpire does not fire when value is not expired', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    vi.setSystemTime(now);

    const a = createTtlAtom<string>('k', 1000, { deleteOnExpire: true });
    await a.set('hello');

    const deleteListener = vi.fn();
    a.addEventListener('delete', deleteListener);

    vi.setSystemTime(now + 500);
    expect(await a.get()).toBe('hello');
    expect(deleteListener).not.toHaveBeenCalled();

    a.dispose();
    vi.useRealTimers();
  });
});

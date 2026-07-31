import { describe, test, expect, vi } from 'vitest';
import { debounce } from '../../src/plugins/debounce';
import { atom } from '../../src/atom';
import { withDriver, withPlugins } from '../../src/modifiers';
import { memoryDriver } from '../../src/drivers/memory';

describe('debounce plugin', () => {
  test('delays write', async () => {
    vi.useFakeTimers();
    const d = memoryDriver();
    const a = atom<string>('k', withDriver(d), withPlugins(debounce<string>(100)));

    await a.set('hello');

    // Not yet written
    expect(await d.get('k')).toBeUndefined();

    await vi.advanceTimersByTimeAsync(100);

    expect((await d.get('k'))?.$v).toBe('hello');
    a.dispose();
    vi.useRealTimers();
  });

  test('coalesces multiple sets', async () => {
    vi.useFakeTimers();
    const d = memoryDriver();
    const a = atom<string>('k', withDriver(d), withPlugins(debounce<string>(100)));

    await a.set('first');
    await a.set('second');
    await a.set('third');

    await vi.advanceTimersByTimeAsync(100);

    // Only last value persisted
    expect((await d.get('k'))?.$v).toBe('third');
    a.dispose();
    vi.useRealTimers();
  });

  test('fires change event after delay', async () => {
    vi.useFakeTimers();
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(debounce<string>(100)));
    const listener = vi.fn();
    a.addEventListener('change', listener);

    await a.set('hello');
    expect(listener).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(100);
    expect(listener).toHaveBeenCalledTimes(1);
    a.dispose();
    vi.useRealTimers();
  });

  test('resets timer on subsequent set', async () => {
    vi.useFakeTimers();
    const d = memoryDriver();
    const a = atom<string>('k', withDriver(d), withPlugins(debounce<string>(100)));

    await a.set('first');

    await vi.advanceTimersByTimeAsync(50);
    await a.set('second');

    await vi.advanceTimersByTimeAsync(50);
    // 100ms from first set passed, but timer was reset at 50ms
    expect(await d.get('k')).toBeUndefined();

    await vi.advanceTimersByTimeAsync(50);
    // 100ms from second set
    expect((await d.get('k'))?.$v).toBe('second');
    a.dispose();
    vi.useRealTimers();
  });

  test('dispose cancels pending debounced write', async () => {
    vi.useFakeTimers();
    const d = memoryDriver();
    const a = atom<string>('k', withDriver(d), withPlugins(debounce<string>(100)));

    await a.set('hello');
    a.dispose();

    await vi.advanceTimersByTimeAsync(200);
    expect(await d.get('k')).toBeUndefined();
    vi.useRealTimers();
  });

  test('does not interfere with get operations', async () => {
    vi.useFakeTimers();
    const d = memoryDriver();
    const a = atom<string>('k', withDriver(d), withPlugins(debounce<string>(100)));

    // Write directly to driver (bypass debounce)
    await d.set('k', { $v: 'direct' });
    expect(await a.get()).toBe('direct');
    a.dispose();
    vi.useRealTimers();
  });
});

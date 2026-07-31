import { describe, test, expect, vi } from 'vitest';
import { validate } from '../../src/plugins/validate';
import { atom } from '../../src/atom';
import { withDriver, withPlugins } from '../../src/modifiers';
import { memoryDriver } from '../../src/drivers/memory';
import { ValidationError } from '../../src/errors';

describe('validate plugin', () => {
  test('allows valid value on set', async () => {
    const a = atom<string>(
      'k',
      withDriver(memoryDriver()),
      withPlugins(
        validate<string>((v) => {
          if (typeof v !== 'string') throw new Error('not a string');
        }),
      ),
    );
    await a.set('hello');
    expect(await a.get()).toBe('hello');
    a.dispose();
  });

  test('throws ValidationError on invalid set', async () => {
    const a = atom<string>(
      'k',
      withDriver(memoryDriver()),
      withPlugins(
        validate<string>((v) => {
          if (typeof v !== 'string') throw new Error('not a string');
        }),
      ),
    );
    await expect(a.set(123 as unknown as string)).rejects.toThrow(ValidationError);
    a.dispose();
  });

  test('blocks set -- value not stored on validation failure', async () => {
    const d = memoryDriver();
    const a = atom<string>(
      'k',
      withDriver(d),
      withPlugins(
        validate<string>((v) => {
          if (typeof v !== 'string') throw new Error('must be string');
        }),
      ),
    );
    await expect(a.set(123 as unknown as string)).rejects.toThrow();
    expect(await d.get('k')).toBeUndefined();
    a.dispose();
  });

  test('returns undefined for invalid data on read', async () => {
    const d = memoryDriver();
    // Write invalid data directly (bypasses plugin)
    await d.set('k', { $v: 123 });

    const a = atom<string>(
      'k',
      withDriver(d),
      withPlugins(
        validate<string>((v) => {
          if (typeof v !== 'string') throw new Error('not a string');
        }),
      ),
    );
    expect(await a.get()).toBeUndefined();
    a.dispose();
  });

  test('reports error on invalid read', async () => {
    const d = memoryDriver();
    await d.set('k', { $v: 123 });

    const a = atom<string>(
      'k',
      withDriver(d),
      withPlugins(
        validate<string>((v) => {
          if (typeof v !== 'string') throw new Error('not a string');
        }),
      ),
    );
    const errorListener = vi.fn();
    a.addEventListener('error', errorListener);

    await a.get();

    expect(errorListener).toHaveBeenCalled();
    const event = errorListener.mock.calls[0][0] as CustomEvent;
    expect(event.detail.error).toBeInstanceOf(ValidationError);
    a.dispose();
  });

  test('validate passes through raw value when valid on read', async () => {
    const d = memoryDriver();
    await d.set('k', { $v: 'hello' });

    const a = atom<string>(
      'k',
      withDriver(d),
      withPlugins(
        validate<string>((v) => {
          if (typeof v !== 'string') throw new Error('not a string');
        }),
      ),
    );
    expect(await a.get()).toBe('hello');
    a.dispose();
  });

  test('validate returns undefined when raw is undefined', async () => {
    const d = memoryDriver();
    const a = atom<string>(
      'k',
      withDriver(d),
      withPlugins(
        validate<string>((v) => {
          if (typeof v !== 'string') throw new Error('not a string');
        }),
      ),
    );
    // key does not exist yet
    expect(await a.get()).toBeUndefined();
    a.dispose();
  });
});

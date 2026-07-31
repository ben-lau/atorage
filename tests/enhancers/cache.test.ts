import { cache } from '../../src/enhancers/cache';
import { memoryDriver } from '../../src/drivers/memory';
import { composeDriver } from '../../src/drivers/compose';

test('cache returns cached value without backend read', async () => {
  let readCount = 0;
  const base = memoryDriver();
  const wrapped: typeof base = {
    ...base,
    async get(key: string) {
      readCount++;
      return base.get(key);
    },
  };
  const cached = composeDriver(wrapped, cache());

  await cached.set('k', { $v: 'hello' });
  readCount = 0;

  await cached.get('k');
  await cached.get('k');
  await cached.get('k');

  // Only first get should read backend (or 0 if set populated cache)
  expect(readCount).toBeLessThanOrEqual(1);
  cached.dispose!();
});

test('cache updates on set', async () => {
  const cached = composeDriver(memoryDriver(), cache());

  await cached.set('k', { $v: 'first' });
  expect(await cached.get('k')).toEqual({ $v: 'first' });

  await cached.set('k', { $v: 'second' });
  expect(await cached.get('k')).toEqual({ $v: 'second' });
  cached.dispose!();
});

test('cache clears on del', async () => {
  const cached = composeDriver(memoryDriver(), cache());

  await cached.set('k', { $v: 'x' });
  await cached.del('k');
  expect(await cached.get('k')).toBeUndefined();
  cached.dispose!();
});

test('cache invalidates on external signal', async () => {
  const base = memoryDriver();
  const cached = composeDriver(base, cache());

  await cached.set('k', { $v: 'original' });
  // Simulate external change by writing directly to base
  await base.set('k', { $v: 'external-change' });

  // Trigger external signal
  // memoryDriver emits self on base.set, but cache should treat sub-driver signals as external.
  // cache subscribes to base — the signal source is 'self' from base's perspective.
  // cache should invalidate regardless of source.
  const result = await cached.get('k');
  expect(result).toEqual({ $v: 'external-change' });
  cached.dispose!();
});

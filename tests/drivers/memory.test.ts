import { memoryDriver } from '../../src/drivers/memory';
import type { ChangeSignal, Raw } from '../../src/types';

test('get returns undefined for missing key', async () => {
  const d = memoryDriver();
  expect(await d.get('missing')).toBeUndefined();
});

test('set and get round-trip', async () => {
  const d = memoryDriver();
  const raw: Raw = { $v: 'hello' };
  await d.set('k', raw);
  expect(await d.get('k')).toEqual(raw);
});

test('has returns false for missing, true for existing', async () => {
  const d = memoryDriver();
  expect(await d.has('missing')).toBe(false);
  await d.set('k', { $v: 1 });
  expect(await d.has('k')).toBe(true);
});

test('del removes the key', async () => {
  const d = memoryDriver();
  await d.set('k', { $v: 1 });
  await d.del('k');
  expect(await d.get('k')).toBeUndefined();
  expect(await d.has('k')).toBe(false);
});

test('keys returns all keys', async () => {
  const d = memoryDriver();
  await d.set('a', { $v: 1 });
  await d.set('b', { $v: 2 });
  const keys = await d.keys();
  expect(keys.sort()).toEqual(['a', 'b']);
});

test('keys with prefix filters', async () => {
  const d = memoryDriver();
  await d.set('user:1', { $v: 1 });
  await d.set('user:2', { $v: 2 });
  await d.set('session:1', { $v: 3 });
  const keys = await d.keys('user:');
  expect(keys.sort()).toEqual(['user:1', 'user:2']);
});

test('overwrite existing key', async () => {
  const d = memoryDriver();
  await d.set('k', { $v: 'old' });
  await d.set('k', { $v: 'new' });
  expect(await d.get('k')).toEqual({ $v: 'new' });
});

test('subscribe receives self signal on set', async () => {
  const d = memoryDriver();
  const signals: ChangeSignal[] = [];
  const unsub = d.subscribe!('k', (s) => signals.push(s));

  await d.set('k', { $v: 1 });
  await d.del('k');

  expect(signals).toEqual([
    { key: 'k', op: 'set', source: 'self' },
    { key: 'k', op: 'del', source: 'self' },
  ]);
  unsub();
});

test('subscribe does not receive signals for other keys', async () => {
  const d = memoryDriver();
  const signals: ChangeSignal[] = [];
  const unsub = d.subscribe!('k', (s) => signals.push(s));

  await d.set('other', { $v: 1 });
  expect(signals).toHaveLength(0);
  unsub();
});

test('subscribe returns unsubscribe function', async () => {
  const d = memoryDriver();
  const signals: ChangeSignal[] = [];
  const unsub = d.subscribe!('k', (s) => signals.push(s));

  await d.set('k', { $v: 1 });
  unsub();
  await d.set('k', { $v: 2 });

  expect(signals).toHaveLength(1);
});

test('dispose clears data', async () => {
  const d = memoryDriver();
  await d.set('k', { $v: 1 });
  d.dispose!();
  expect(await d.get('k')).toBeUndefined();
});

test('driver has a name', () => {
  const d = memoryDriver();
  expect(typeof d.name).toBe('string');
  expect(d.name.length).toBeGreaterThan(0);
});

test('available returns true', async () => {
  const d = memoryDriver();
  expect(await d.available!()).toBe(true);
});

// §7.1 contract: self signal must dispatch SYNCHRONOUSLY before set/del resolve.
// The atom layer increments _selfWrites before awaiting set, decrements after.
// If the driver deferred the self-signal past resolve, the counter would already
// be 0 and the atom would treat its own write as a peer write (wasted driver.get).
test('set: self signal fires synchronously before set resolves', async () => {
  const d = memoryDriver();
  let firedBeforeResolve = false;
  d.subscribe!('k', () => {
    firedBeforeResolve = true;
  });

  // subscribe callback should run during the await, before set() resolves.
  await d.set('k', { $v: 1 });
  expect(firedBeforeResolve).toBe(true);
});

test('del: self signal fires synchronously before del resolves', async () => {
  const d = memoryDriver();
  await d.set('k', { $v: 1 });
  let firedBeforeResolve = false;
  d.subscribe!('k', () => {
    firedBeforeResolve = true;
  });

  await d.del('k');
  expect(firedBeforeResolve).toBe(true);
});

// Stronger ordering lock: signal callback runs before any continuation chained
// off the set() promise. This is the exact invariant the atom relies on.
test('set: signal callback runs before chained then-continuation', async () => {
  const d = memoryDriver();
  const order: string[] = [];
  d.subscribe!('k', () => order.push('signal'));

  await d.set('k', { $v: 1 }).then(() => order.push('then'));

  expect(order).toEqual(['signal', 'then']);
});

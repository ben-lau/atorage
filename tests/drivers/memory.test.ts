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
  const keys = await d.keys!();
  expect(keys.sort()).toEqual(['a', 'b']);
});

test('keys with prefix filters', async () => {
  const d = memoryDriver();
  await d.set('user:1', { $v: 1 });
  await d.set('user:2', { $v: 2 });
  await d.set('session:1', { $v: 3 });
  const keys = await d.keys!('user:');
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

// §7.1 contract: the self signal must dispatch SYNCHRONOUSLY DURING the
// set/del call body — before the returned promise resolves. The atom layer
// increments _selfWrites before awaiting set and decrements after; if the
// driver deferred the self-signal past resolve (e.g. via queueMicrotask or
// Promise.resolve().then), the counter would already be 0 and the atom would
// treat its own write as a peer write (wasted driver.get).
//
// The NO-AWAIT shape below is the ONLY form that distinguishes sync-in-body
// from deferred-emit. Awaiting `d.set(...)` (or chaining `.then`) makes the
// test vacuous: a microtask scheduled during set()'s body runs before the
// await resumes (resumption is itself a later microtask), so even a deferred
// emit would set the flag to true by assertion time. Do NOT "fix" these tests
// by adding `await` — that reintroduces the vacuousness the reviewer found.
test('set: self signal fires synchronously DURING the set call (no await)', () => {
  const d = memoryDriver();
  let firedDuringCall = false;
  d.subscribe!('k', () => {
    firedDuringCall = true;
  });

  // Do NOT await: a sync-in-body emit fires on this line; a deferred emit does not.
  d.set('k', { $v: 1 });
  expect(firedDuringCall).toBe(true);
});

test('del: self signal fires synchronously DURING the del call (no await)', async () => {
  const d = memoryDriver();
  await d.set('k', { $v: 1 }); // seed via a separate awaited call, not the one under test
  let firedDuringCall = false;
  d.subscribe!('k', () => {
    firedDuringCall = true;
  });

  // Do NOT await: a sync-in-body emit fires on this line; a deferred emit does not.
  d.del('k');
  expect(firedDuringCall).toBe(true);
});

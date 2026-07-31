import { atom } from '../../src/atom';
import { withDriver } from '../../src/modifiers';
import { memoryDriver } from '../../src/drivers/memory';

test('same-driver same-key atoms sync via self signal', async () => {
  const d = memoryDriver();
  const a = atom<string>('k', withDriver(d));
  const b = atom<string>('k', withDriver(d));

  const bChanges: unknown[] = [];
  b.addEventListener('change', (e) => bChanges.push((e as CustomEvent).detail));

  await a.set('hello');

  // b should receive change via driver self signal (a's set → self → b)
  await new Promise((r) => setTimeout(r, 10));
  expect(bChanges.length).toBe(1);
  expect(bChanges[0]).toMatchObject({ value: 'hello', source: 'self' });

  // b reads new value
  expect(await b.get()).toBe('hello');

  a.dispose();
  b.dispose();
});

test('atom does not receive its own self signal (no echo)', async () => {
  const d = memoryDriver();
  const a = atom<string>('k', withDriver(d));

  const aChanges: unknown[] = [];
  a.addEventListener('change', (e) => aChanges.push((e as CustomEvent).detail));

  await a.set('x');

  // a should receive exactly one change (from its own set dispatch, not from signal echo)
  expect(aChanges.length).toBe(1);
  a.dispose();
});

test('delete syncs to peer', async () => {
  const d = memoryDriver();
  const a = atom<string>('k', withDriver(d));
  const b = atom<string>('k', withDriver(d));
  await a.set('hello');

  const bDeletes: unknown[] = [];
  b.addEventListener('delete', (e) => bDeletes.push((e as CustomEvent).detail));

  await a.del();

  await new Promise((r) => setTimeout(r, 10));
  expect(bDeletes.length).toBe(1);
  a.dispose();
  b.dispose();
});

test('different-key atoms do not cross-notify', async () => {
  const d = memoryDriver();
  const a = atom<string>('key-a', withDriver(d));
  const b = atom<string>('key-b', withDriver(d));

  const bChanges: unknown[] = [];
  b.addEventListener('change', (e) => bChanges.push((e as CustomEvent).detail));

  await a.set('value');

  await new Promise((r) => setTimeout(r, 10));
  expect(bChanges.length).toBe(0);
  a.dispose();
  b.dispose();
});

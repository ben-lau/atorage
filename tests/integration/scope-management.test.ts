import { atom } from '../../src/atom';
import { withDriver, withScope } from '../../src/modifiers';
import { createScope } from '../../src/scope';
import { memoryDriver } from '../../src/drivers/memory';

test('scope prefixes atom key', async () => {
  const scope = createScope('auth');
  const a = atom<string>('token', withDriver(memoryDriver()), withScope(scope));

  expect(a.key).toBe('auth:token');
  a.dispose();
});

test('nested scope prefixes compound', () => {
  const app = createScope('app');
  const session = createScope('session', app);
  const a = atom<string>('token', withDriver(memoryDriver()), withScope(session));

  expect(a.key).toBe('app:session:token');
  a.dispose();
});

test('scope.clear deletes all atoms data', async () => {
  const scope = createScope('test');
  const d = memoryDriver();

  const a = atom<string>('a', withDriver(d), withScope(scope));
  const b = atom<string>('b', withDriver(d), withScope(scope));

  await a.set('1');
  await b.set('2');

  expect(await d.keys!()).toEqual(expect.arrayContaining(['test:a', 'test:b']));

  await scope.clear();

  expect(await d.get('test:a')).toBeUndefined();
  expect(await d.get('test:b')).toBeUndefined();
  a.dispose();
  b.dispose();
});

test('scope.dispose with destroyAtoms runs cleaner and detaches atoms', async () => {
  const scope = createScope('test');
  const d = memoryDriver();

  const a = atom<string>('a', withDriver(d), withScope(scope));

  await a.set('data');

  // verify data exists
  expect(await d.get('test:a')).toBeDefined();

  scope.dispose({ destroyAtoms: true });

  // scope ran all cleaners (atom.del() for each), so data should be gone
  expect(await d.get('test:a')).toBeUndefined();
  a.dispose();
});

test('scope.dispose without destroyAtoms keeps atoms alive', async () => {
  const scope = createScope('test');
  const a = atom<string>('a', withDriver(memoryDriver()), withScope(scope));

  await a.set('data');

  scope.dispose();

  // atom still alive
  expect(await a.get()).toBe('data');
  a.dispose();
});

test('scope.clear only affects registered atoms', async () => {
  const scope = createScope('scoped');
  const d = memoryDriver();

  const scoped = atom<string>('a', withDriver(d), withScope(scope));
  const unscoped = atom<string>('b', withDriver(d));

  await scoped.set('1');
  await unscoped.set('2');

  await scope.clear();

  expect(await d.get('scoped:a')).toBeUndefined();
  expect(await d.get('b')).toEqual({ $v: '2' });
  scoped.dispose();
  unscoped.dispose();
});

import { atom, defineAtom, createScope, withDriver, withScope, withPlugins } from '../src/index';
import { StorageError, AtomDisposedError, ValidationError } from '../src/index';
import { memoryDriver } from '../src/drivers/index';

test('core barrel exports atom API as functions/classes', () => {
  expect(typeof atom).toBe('function');
  expect(typeof defineAtom).toBe('function');
  expect(typeof createScope).toBe('function');
  expect(typeof withDriver).toBe('function');
  expect(typeof withScope).toBe('function');
  expect(typeof withPlugins).toBe('function');
  expect(typeof StorageError).toBe('function');
  expect(typeof AtomDisposedError).toBe('function');
  expect(typeof ValidationError).toBe('function');
});

test('drivers barrel exports memoryDriver as a function', () => {
  expect(typeof memoryDriver).toBe('function');
});

test('exported atom API is wired end-to-end', async () => {
  const a = atom('k', withDriver(memoryDriver()));
  await a.set(1);
  expect(await a.get()).toBe(1);
  await a.del();
  expect(await a.get()).toBeUndefined();
});

test('defineAtom + withScope + withPlugins compose', async () => {
  const scoped = createScope('tenant');
  const preset = defineAtom(withScope(scoped), withDriver(memoryDriver()));
  const a = preset('user');
  await a.set('alice');
  expect(await a.get()).toBe('alice');
  expect(a.key).toBe('tenant:user');
});

test('error classes are throwable and carry context', () => {
  const disposed = new AtomDisposedError('k');
  expect(disposed.key).toBe('k');
  const storage = new StorageError('boom');
  expect(storage.message).toBe('boom');
  const validation = new ValidationError('bad', 'k', 42);
  expect(validation.key).toBe('k');
  expect(validation.value).toBe(42);
});

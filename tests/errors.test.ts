import { StorageError, AtomDisposedError, ValidationError } from '../src/errors';

test('StorageError is Error subclass with name', () => {
  const err = new StorageError('boom');
  expect(err).toBeInstanceOf(Error);
  expect(err).toBeInstanceOf(StorageError);
  expect(err.name).toBe('StorageError');
  expect(err.message).toBe('boom');
});

test('AtomDisposedError carries key', () => {
  const err = new AtomDisposedError('token');
  expect(err).toBeInstanceOf(Error);
  expect(err.name).toBe('AtomDisposedError');
  expect(err.message).toContain('token');
});

test('ValidationError carries key and value', () => {
  const err = new ValidationError('bad', 'token', 42);
  expect(err).toBeInstanceOf(Error);
  expect(err.name).toBe('ValidationError');
  expect(err.key).toBe('token');
  expect(err.value).toBe(42);
});

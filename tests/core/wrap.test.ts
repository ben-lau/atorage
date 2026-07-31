import {
  wrap,
  unwrap,
  createNamespacedMeta,
  readDriverMeta,
  writeDriverMeta,
} from '../../src/core/wrap';
import type { Raw } from '../../src/types';

test('wrap value with no meta → { $v } only', () => {
  expect(wrap('hello', {})).toEqual({ $v: 'hello' });
});

test('wrap value with meta → { $v, $m }', () => {
  const meta = { ttl: { exp: 123 } };
  expect(wrap('hello', meta)).toEqual({ $v: 'hello', $m: { ttl: { exp: 123 } } });
});

test('wrap undefined value → $v is null', () => {
  expect(wrap(undefined, {})).toEqual({ $v: null });
});

test('unwrap Raw with envelope → { value, meta }', () => {
  const raw: Raw = { $v: 'hello', $m: { ttl: { exp: 123 } } };
  expect(unwrap(raw)).toEqual({ value: 'hello', meta: { ttl: { exp: 123 } } });
});

test('unwrap Raw with no $m → meta is {}', () => {
  const raw: Raw = { $v: 'hello' };
  expect(unwrap(raw)).toEqual({ value: 'hello', meta: {} });
});

test('unwrap null/undefined → value undefined, meta {}', () => {
  expect(unwrap(undefined)).toEqual({ value: undefined, meta: {} });
  expect(unwrap(null)).toEqual({ value: undefined, meta: {} });
});

test('unwrap bare value (no envelope) → treated as raw value', () => {
  expect(unwrap('bare-string')).toEqual({ value: 'bare-string', meta: {} });
  expect(unwrap({ notEnvelope: true })).toEqual({ value: { notEnvelope: true }, meta: {} });
});

test('createNamespacedMeta isolates per plugin name', () => {
  const store: Record<string, Record<string, unknown>> = {};
  const ttlMeta = createNamespacedMeta('ttl', store);
  const encryptMeta = createNamespacedMeta('encrypt', store);

  ttlMeta.set({ exp: 999 });
  encryptMeta.set({ alg: 'AES-GCM' });

  expect(ttlMeta.get()).toEqual({ exp: 999 });
  expect(encryptMeta.get()).toEqual({ alg: 'AES-GCM' });
  expect(store).toEqual({ ttl: { exp: 999 }, encrypt: { alg: 'AES-GCM' } });
});

test('createNamespacedMeta get returns undefined when not set', () => {
  const store: Record<string, Record<string, unknown>> = {};
  const meta = createNamespacedMeta('absent', store);
  expect(meta.get()).toBeUndefined();
});

test('createNamespacedMeta does not stomp other plugin namespace on overwrite', () => {
  const store: Record<string, Record<string, unknown>> = {};
  const ttlMeta = createNamespacedMeta('ttl', store);
  const encryptMeta = createNamespacedMeta('encrypt', store);

  ttlMeta.set({ exp: 1 });
  encryptMeta.set({ alg: 'AES-GCM' });
  // ttl plugin rewrites its own namespace — encrypt namespace must survive
  ttlMeta.set({ exp: 2 });

  expect(ttlMeta.get()).toEqual({ exp: 2 });
  expect(encryptMeta.get()).toEqual({ alg: 'AES-GCM' });
  expect(store).toEqual({ ttl: { exp: 2 }, encrypt: { alg: 'AES-GCM' } });
});

test('readDriverMeta reads __driver namespace', () => {
  const raw: Raw = { $v: 'x', $m: { __driver: { ver: 42 } } };
  expect(readDriverMeta(raw)).toEqual({ ver: 42 });
});

test('readDriverMeta returns undefined when no __driver', () => {
  const raw: Raw = { $v: 'x' };
  expect(readDriverMeta(raw)).toBeUndefined();
});

test('writeDriverMeta sets __driver namespace and returns new Raw', () => {
  const raw: Raw = { $v: 'x' };
  const result = writeDriverMeta(raw, { ver: 7 });
  expect(result.$m?.__driver).toEqual({ ver: 7 });
  // original $v preserved
  expect(result.$v).toBe('x');
});

test('writeDriverMeta preserves existing plugin namespaces', () => {
  const raw: Raw = { $v: 'x', $m: { ttl: { exp: 5 } } };
  const result = writeDriverMeta(raw, { ver: 7 });
  expect(result.$m).toEqual({ ttl: { exp: 5 }, __driver: { ver: 7 } });
});

test('__driver round-trips via readDriverMeta / writeDriverMeta', () => {
  const raw: Raw = { $v: 'y' };
  const stamped = writeDriverMeta(raw, { ver: 9 });
  const store = stamped.$m ?? {};
  expect(store.__driver).toEqual({ ver: 9 });
  expect(readDriverMeta(stamped)).toEqual({ ver: 9 });
});

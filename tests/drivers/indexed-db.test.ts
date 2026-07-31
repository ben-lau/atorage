// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { indexedDBDriver } from '../../src/drivers/indexed-db';
import type { IndexedDBDriverOptions } from '../../src/drivers/indexed-db';
import type { Raw, ChangeSignal } from '../../src/types';

let counter = 0;
let driver: ReturnType<typeof indexedDBDriver>;

function createDriver(opts?: IndexedDBDriverOptions) {
  return indexedDBDriver({ dbName: `test-${++counter}`, ...opts });
}

afterEach(async () => {
  if (driver) await driver.dispose!();
});

describe('indexedDBDriver', () => {
  it('available() returns true', () => {
    driver = createDriver();
    expect(driver.available!()).toBe(true);
  });

  it('set then get round-trip with Raw envelope', async () => {
    driver = createDriver();
    const raw: Raw = { $v: 'hello' };
    await driver.set('foo', raw);
    expect(await driver.get('foo')).toEqual(raw);
  });

  it('stores complex objects', async () => {
    driver = createDriver();
    const raw: Raw = { $v: { nested: { arr: [1, 2, 3] } } };
    await driver.set('complex', raw);
    expect(await driver.get('complex')).toEqual(raw);
  });

  it('get non-existent key returns undefined', async () => {
    driver = createDriver();
    expect(await driver.get('missing')).toBeUndefined();
  });

  it('has returns false for missing, true for existing', async () => {
    driver = createDriver();
    expect(await driver.has('foo')).toBe(false);
    await driver.set('foo', { $v: 1 });
    expect(await driver.has('foo')).toBe(true);
  });

  it('del removes the key', async () => {
    driver = createDriver();
    await driver.set('foo', { $v: 'bar' });
    await driver.del('foo');
    expect(await driver.get('foo')).toBeUndefined();
  });

  it('keys returns all keys', async () => {
    driver = createDriver();
    await driver.set('a', { $v: 1 });
    await driver.set('b', { $v: 2 });
    const keys = await driver.keys!();
    expect(keys).toEqual(expect.arrayContaining(['a', 'b']));
  });

  it('keys with prefix filters', async () => {
    driver = createDriver();
    await driver.set('user:1', { $v: 'alice' });
    await driver.set('user:2', { $v: 'bob' });
    await driver.set('post:1', { $v: 'hello' });
    const keys = await driver.keys!('user:');
    expect(keys).toEqual(expect.arrayContaining(['user:1', 'user:2']));
    expect(keys.length).toBe(2);
  });

  it('overwrite existing key', async () => {
    driver = createDriver();
    await driver.set('foo', { $v: 'old' });
    await driver.set('foo', { $v: 'new' });
    expect(await driver.get('foo')).toEqual({ $v: 'new' });
  });

  // §7.1 self-signal contract for IDB: the signal fires synchronously inside
  // set()'s body *after* the put-request await resolves but *before* set()
  // itself resolves. The await-then-check form below proves the signal is
  // received as a result of the awaited set. A no-await test would be
  // vacuous for IDB (the put cannot complete synchronously), so it is
  // intentionally omitted — see task-3-report.md.
  it('subscribe receives self signal on set', async () => {
    driver = createDriver();
    const signals: ChangeSignal[] = [];
    const unsub = driver.subscribe!('foo', (s) => signals.push(s));

    await driver.set('foo', { $v: 1 });

    expect(signals).toContainEqual({ key: 'foo', op: 'set', source: 'self' });
    unsub();
  });

  it('subscribe receives self signal on del', async () => {
    driver = createDriver();
    await driver.set('foo', { $v: 1 });
    const signals: ChangeSignal[] = [];
    const unsub = driver.subscribe!('foo', (s) => signals.push(s));

    await driver.del('foo');

    expect(signals).toContainEqual({ key: 'foo', op: 'del', source: 'self' });
    unsub();
  });

  it('subscribe does not receive signals for other keys', async () => {
    driver = createDriver();
    const signals: ChangeSignal[] = [];
    const unsub = driver.subscribe!('foo', (s) => signals.push(s));

    await driver.set('bar', { $v: 1 });

    expect(signals).toHaveLength(0);
    unsub();
  });

  it('custom dbName and storeName', async () => {
    driver = createDriver({ dbName: 'custom-db', storeName: 'custom-store' });
    await driver.set('foo', { $v: 1 });
    expect(await driver.get('foo')).toEqual({ $v: 1 });
  });
});

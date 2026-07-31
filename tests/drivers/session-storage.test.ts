// @vitest-environment happy-dom
import { sessionStorageDriver } from '../../src/drivers/session-storage';
import type { ChangeSignal, Raw } from '../../src/types';

describe('sessionStorageDriver', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('available() returns true in happy-dom', () => {
    const driver = sessionStorageDriver();
    expect(driver.available!()).toBe(true);
  });

  it('set then get round-trip with Raw envelope', async () => {
    const driver = sessionStorageDriver();
    const raw: Raw = { $v: 'hello' };
    await driver.set('foo', raw);
    expect(await driver.get('foo')).toEqual(raw);
  });

  it('get non-existent key returns undefined', async () => {
    const driver = sessionStorageDriver();
    expect(await driver.get('missing')).toBeUndefined();
  });

  it('has returns false for missing, true for existing', async () => {
    const driver = sessionStorageDriver();
    expect(await driver.has('foo')).toBe(false);
    await driver.set('foo', { $v: 1 });
    expect(await driver.has('foo')).toBe(true);
  });

  it('del removes the key', async () => {
    const driver = sessionStorageDriver();
    await driver.set('foo', { $v: 'bar' });
    await driver.del('foo');
    expect(await driver.get('foo')).toBeUndefined();
  });

  it('keys returns all keys', async () => {
    const driver = sessionStorageDriver();
    await driver.set('a', { $v: 1 });
    await driver.set('b', { $v: 2 });
    const keys = await driver.keys!();
    expect(keys).toEqual(expect.arrayContaining(['a', 'b']));
    expect(keys.length).toBe(2);
  });

  it('keys with prefix filters', async () => {
    const driver = sessionStorageDriver();
    await driver.set('user:1', { $v: 'alice' });
    await driver.set('user:2', { $v: 'bob' });
    await driver.set('post:1', { $v: 'hello' });
    const keys = await driver.keys!('user:');
    expect(keys).toEqual(expect.arrayContaining(['user:1', 'user:2']));
    expect(keys.length).toBe(2);
  });

  it('overwrite existing key', async () => {
    const driver = sessionStorageDriver();
    await driver.set('foo', { $v: 'old' });
    await driver.set('foo', { $v: 'new' });
    expect(await driver.get('foo')).toEqual({ $v: 'new' });
  });

  it('subscribe receives self signal on set', async () => {
    const driver = sessionStorageDriver();
    const signals: ChangeSignal[] = [];
    const unsub = driver.subscribe!('foo', (s) => signals.push(s));

    await driver.set('foo', { $v: 1 });

    expect(signals).toContainEqual({ key: 'foo', op: 'set', source: 'self' });
    unsub();
  });

  it('subscribe receives self signal on del', async () => {
    const driver = sessionStorageDriver();
    await driver.set('foo', { $v: 1 });
    const signals: ChangeSignal[] = [];
    const unsub = driver.subscribe!('foo', (s) => signals.push(s));

    await driver.del('foo');

    expect(signals).toContainEqual({ key: 'foo', op: 'del', source: 'self' });
    unsub();
  });

  it('subscribe does not receive signals for other keys', async () => {
    const driver = sessionStorageDriver();
    const signals: ChangeSignal[] = [];
    const unsub = driver.subscribe!('foo', (s) => signals.push(s));

    await driver.set('bar', { $v: 1 });

    expect(signals).toHaveLength(0);
    unsub();
  });

  it('subscribe external signal from storage event', async () => {
    const driver = sessionStorageDriver();
    const signals: ChangeSignal[] = [];
    const unsub = driver.subscribe!('foo', (s) => signals.push(s));

    // Simulate another same-tab window writing to sessionStorage via storage event.
    const storageEvent = new StorageEvent('storage', {
      key: 'foo',
      newValue: JSON.stringify({ $v: 'external' }),
      storageArea: window.sessionStorage,
    });
    window.dispatchEvent(storageEvent);

    expect(signals).toContainEqual({ key: 'foo', op: 'set', source: 'external' });
    unsub();
  });

  it('subscribe external del signal when newValue is null', async () => {
    const driver = sessionStorageDriver();
    const signals: ChangeSignal[] = [];
    const unsub = driver.subscribe!('foo', (s) => signals.push(s));

    const storageEvent = new StorageEvent('storage', {
      key: 'foo',
      newValue: null,
      storageArea: window.sessionStorage,
    });
    window.dispatchEvent(storageEvent);

    expect(signals).toContainEqual({ key: 'foo', op: 'del', source: 'external' });
    unsub();
  });

  it('subscribe ignores storage events for other keys', async () => {
    const driver = sessionStorageDriver();
    const signals: ChangeSignal[] = [];
    const unsub = driver.subscribe!('foo', (s) => signals.push(s));

    const storageEvent = new StorageEvent('storage', {
      key: 'bar',
      newValue: '{}',
      storageArea: window.sessionStorage,
    });
    window.dispatchEvent(storageEvent);

    expect(signals).toHaveLength(0);
    unsub();
  });

  it('dispose removes storage event listener', async () => {
    const driver = sessionStorageDriver();
    const signals: ChangeSignal[] = [];
    driver.subscribe!('foo', (s) => signals.push(s));

    driver.dispose!();

    const storageEvent = new StorageEvent('storage', {
      key: 'foo',
      newValue: '{}',
      storageArea: window.sessionStorage,
    });
    window.dispatchEvent(storageEvent);

    expect(signals).toHaveLength(0);
  });

  it('get returns undefined for corrupt JSON without throwing', async () => {
    const driver = sessionStorageDriver();
    // Inject a non-JSON payload directly into sessionStorage (simulates a
    // legacy/corrupt write by another same-tab window or pre-existing data).
    window.sessionStorage.setItem('broken', 'not-json{');
    expect(await driver.get('broken')).toBeUndefined();
  });

  // §7.1 contract: the self signal must dispatch SYNCHRONOUSLY DURING the
  // set/del call body — before the returned promise resolves. The atom layer
  // increments _selfWrites before awaiting set and decrements after; if the
  // driver deferred the self-signal past resolve (e.g. via queueMicrotask),
  // the counter would already be 0 and the atom would treat its own write as
  // a peer write. The NO-AWAIT shape below is the ONLY form that distinguishes
  // sync-in-body from deferred-emit — do NOT "fix" by adding await.
  it('set: self signal fires synchronously DURING the set call (no await)', () => {
    const driver = sessionStorageDriver();
    let firedDuringCall = false;
    driver.subscribe!('foo', () => {
      firedDuringCall = true;
    });

    // Do NOT await: a sync-in-body emit fires on this line; a deferred emit does not.
    driver.set('foo', { $v: 1 });
    expect(firedDuringCall).toBe(true);
  });

  it('del: self signal fires synchronously DURING the del call (no await)', async () => {
    const driver = sessionStorageDriver();
    await driver.set('foo', { $v: 1 }); // seed via a separate awaited call
    let firedDuringCall = false;
    driver.subscribe!('foo', () => {
      firedDuringCall = true;
    });

    // Do NOT await: a sync-in-body emit fires on this line; a deferred emit does not.
    driver.del('foo');
    expect(firedDuringCall).toBe(true);
  });
});

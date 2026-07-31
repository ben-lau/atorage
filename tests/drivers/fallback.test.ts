import { fallbackDriver } from '../../src/drivers/fallback';
import { memoryDriver } from '../../src/drivers/memory';
import type { ChangeSignal, Driver, Raw } from '../../src/types';

// ── write-to-active / degrade-on-failure ──────────────────────────

test('falls back to second driver when first fails', async () => {
  const failing: Driver = {
    name: 'failing',
    async get() {
      throw new Error('fail');
    },
    async set() {
      throw new Error('fail');
    },
    async del() {
      throw new Error('fail');
    },
    async has() {
      throw new Error('fail');
    },
    async keys() {
      return [];
    },
    available() {
      return true;
    },
  };
  const ok = memoryDriver();
  const fb = fallbackDriver([failing, ok]);

  await fb.set('k', { $v: 'hello' });
  // set stamps an auto-incrementing __driver.ver (spec §7.2) — get returns the
  // full envelope including the version meta it wrote.
  expect(await fb.get('k')).toEqual({ $v: 'hello', $m: { __driver: { ver: 1 } } });
  fb.dispose!();
});

test('writes version number to __driver meta on set', async () => {
  const d = memoryDriver();
  const fb = fallbackDriver([d]);

  await fb.set('k', { $v: 'hello' });
  const raw = (await d.get('k')) as Raw;
  expect(raw.$m?.__driver).toBeDefined();
  expect(typeof raw.$m?.__driver?.ver).toBe('number');
  fb.dispose!();
});

// ── read reconciliation ───────────────────────────────────────────

test('get reads latest version across all sub-drivers (read reconciliation)', async () => {
  const d1 = memoryDriver();
  const d2 = memoryDriver();

  // d1 has ver 1, d2 has ver 5 — get must return ver 5's value regardless of active pointer
  await d1.set('k', { $v: 'd1-value', $m: { __driver: { ver: 1 } } });
  await d2.set('k', { $v: 'd2-value', $m: { __driver: { ver: 5 } } });

  const fb = fallbackDriver([d1, d2]);
  const result = await fb.get('k');
  expect(result).toEqual({ $v: 'd2-value', $m: { __driver: { ver: 5 } } });
  fb.dispose!();
});

test('get reconciliation picks highest version (read-time, not init-time)', async () => {
  const d1 = memoryDriver();
  const d2 = memoryDriver();

  // Manually write higher version to d2
  await d2.set('k', { $v: 'newer', $m: { __driver: { ver: 10 } } });
  await d1.set('k', { $v: 'older', $m: { __driver: { ver: 1 } } });

  const fb = fallbackDriver([d1, d2]);
  const result = await fb.get('k');
  expect(result).toEqual({ $v: 'newer', $m: { __driver: { ver: 10 } } });
  fb.dispose!();
});

test('no version number treated as v0 (oldest) during read reconciliation', async () => {
  const d1 = memoryDriver();
  const d2 = memoryDriver();

  // d1 has value but no version, d2 has version 1
  await d1.set('k', { $v: 'no-version' });
  await d2.set('k', { $v: 'versioned', $m: { __driver: { ver: 1 } } });

  const fb = fallbackDriver([d1, d2]);
  const result = await fb.get('k');
  expect(result).toEqual({ $v: 'versioned', $m: { __driver: { ver: 1 } } });
  fb.dispose!();
});

test('read reconciliation tie broken by array order (first wins)', async () => {
  const d1 = memoryDriver();
  const d2 = memoryDriver();

  // Same version on both — array-order first (d1) wins
  await d1.set('k', { $v: 'first', $m: { __driver: { ver: 3 } } });
  await d2.set('k', { $v: 'second', $m: { __driver: { ver: 3 } } });

  const fb = fallbackDriver([d1, d2]);
  const result = await fb.get('k');
  expect(result).toEqual({ $v: 'first', $m: { __driver: { ver: 3 } } });
  fb.dispose!();
});

test('get returns undefined when no driver has the key', async () => {
  const fb = fallbackDriver([memoryDriver(), memoryDriver()]);
  expect(await fb.get('missing')).toBeUndefined();
  fb.dispose!();
});

test('del removes from active (write) driver', async () => {
  const d = memoryDriver();
  const fb = fallbackDriver([d]);

  await fb.set('k', { $v: 'x' });
  await fb.del('k');
  expect(await fb.get('k')).toBeUndefined();
  fb.dispose!();
});

test('has uses read reconciliation (true if any sub-driver has the key)', async () => {
  const fb = fallbackDriver([memoryDriver()]);
  expect(await fb.has('k')).toBe(false);
  await fb.set('k', { $v: 'x' });
  expect(await fb.has('k')).toBe(true);
  fb.dispose!();
});

test('keys from first driver (keys is global, not per-active)', async () => {
  const d = memoryDriver();
  const fb = fallbackDriver([d]);
  await fb.set('a', { $v: 1 });
  await fb.set('b', { $v: 2 });
  const keys = await fb.keys!();
  expect(keys.sort()).toEqual(['a', 'b']);
  fb.dispose!();
});

test('version number increments on subsequent sets', async () => {
  const d = memoryDriver();
  const fb = fallbackDriver([d]);

  await fb.set('k', { $v: 'first' });
  const raw1 = (await d.get('k')) as Raw;
  const ver1 = raw1.$m?.__driver?.ver as number;

  await fb.set('k', { $v: 'second' });
  const raw2 = (await d.get('k')) as Raw;
  const ver2 = raw2.$m?.__driver?.ver as number;

  expect(ver2).toBeGreaterThan(ver1);
  fb.dispose!();
});

// ── no-switch-back (lifetime-pinned write pointer) ────────────────

test('does not switch back to recovered driver (get still reads latest via reconciliation)', async () => {
  let shouldFail = true;
  const flaky: Driver = {
    name: 'flaky',
    async get() {
      if (shouldFail) throw new Error('down');
      return undefined;
    },
    async set() {
      if (shouldFail) throw new Error('down');
    },
    async del() {
      if (shouldFail) throw new Error('down');
    },
    async has() {
      if (shouldFail) throw new Error('down');
      return false;
    },
    async keys() {
      return [];
    },
    available() {
      return true;
    },
  };
  const backup = memoryDriver();
  const fb = fallbackDriver([flaky, backup]);

  // First set fails on flaky, falls back to backup (writes backup with ver=1)
  await fb.set('k', { $v: 'data' });

  // Flaky recovers
  shouldFail = false;

  const result = await fb.get('k');
  // backup got the degraded write with ver=1 (spec §7.2 version stamping).
  expect(result).toEqual({ $v: 'data', $m: { __driver: { ver: 1 } } });
  fb.dispose!();
});

test('set does not switch back to recovered write pointer (write stays on backup)', async () => {
  let shouldFail = true;
  const writtenTo: string[] = [];
  const flaky: Driver = {
    name: 'flaky',
    async get() {
      return undefined;
    },
    async set(_key: string) {
      if (shouldFail) throw new Error('down');
      writtenTo.push('flaky');
    },
    async del() {
      if (shouldFail) throw new Error('down');
    },
    async has() {
      return false;
    },
    async keys() {
      return [];
    },
    available() {
      return true;
    },
  };
  const backup = memoryDriver();
  const backupSpy: Driver = {
    ...backup,
    async set(key: string, raw: Raw) {
      writtenTo.push('backup');
      return backup.set(key, raw);
    },
  };
  const fb = fallbackDriver([flaky, backupSpy]);

  // First set fails on flaky → falls back to backup
  await fb.set('k', { $v: 'data' });
  expect(writtenTo).toContain('backup');

  // Flaky recovers
  shouldFail = false;
  writtenTo.length = 0;

  // Second set should still write to backup (no switch-back on write path)
  await fb.set('k', { $v: 'data2' });
  expect(writtenTo).toEqual(['backup']);
  fb.dispose!();
});

// ── cross-tab latest-version scenario ─────────────────────────────
// Per spec §7.2: tab1 degrades, writes ls ver=7; tab2 active=idb ver=5;
// tab2's get must read ls and get the latest (ver=7).

test('cross-tab: degraded tab writes higher version, other tab reads it via reconciliation', async () => {
  // Simulate two drivers holding different-version copies of the same key
  // (e.g. tab1 wrote to its degraded-secondary ls=ver7, tab2's active idb=ver5).
  const idbSim = memoryDriver(); // tab2's active — older copy
  const lsSim = memoryDriver(); // tab1's degraded secondary — newer copy

  await idbSim.set('k', { $v: 5, $m: { __driver: { ver: 5 } } });
  await lsSim.set('k', { $v: 7, $m: { __driver: { ver: 7 } } });

  // tab2's fallback uses [idb, ls]; even though its active pointer is idb (idx 0),
  // get must traverse and pick ls's ver=7.
  const fb = fallbackDriver([idbSim, lsSim]);
  const result = await fb.get('k');
  expect(result).toEqual({ $v: 7, $m: { __driver: { ver: 7 } } });
  fb.dispose!();
});

// ── subscribe: self signal ────────────────────────────────────────

test('subscribe receives self signal on set', async () => {
  const fb = fallbackDriver([memoryDriver()]);
  const signals: ChangeSignal[] = [];
  const unsub = fb.subscribe!('k', (s) => signals.push(s));

  await fb.set('k', { $v: 1 });

  expect(signals).toContainEqual({ key: 'k', op: 'set', source: 'self' });
  unsub();
  fb.dispose!();
});

// §7.1 contract: the self signal must be re-emitted BEFORE fallback.set
// resolves (so the atom's _selfWrites counter is still incremented).
test('subscribe self signal re-emitted before set resolves (sync-before-resolve)', async () => {
  let signalArrivedBeforeResolve = false;
  const fb = fallbackDriver([memoryDriver()]);
  const unsub = fb.subscribe!('k', () => {
    // If this callback runs before the await below resolves, the flag flips.
    signalArrivedBeforeResolve = true;
  });

  let resolved = false;
  await fb.set('k', { $v: 1 }).then(() => {
    resolved = true;
  });
  expect(resolved).toBe(true);
  expect(signalArrivedBeforeResolve).toBe(true);
  unsub();
  fb.dispose!();
});

test('subscribe does not double-emit self signal', async () => {
  const d = memoryDriver();
  const fb = fallbackDriver([d]);
  const signals: ChangeSignal[] = [];
  const unsub = fb.subscribe!('k', (s) => signals.push(s));

  await fb.set('k', { $v: 1 });

  // Should only receive one self signal (from fallback's own emit, not from sub-driver)
  const selfSetSignals = signals.filter((s) => s.source === 'self' && s.op === 'set');
  expect(selfSetSignals).toHaveLength(1);
  unsub();
  fb.dispose!();
});

// ── subscribe: external aggregation ───────────────────────────────
// A stub driver emitting an externally-originated signal must be re-emitted by
// fallback to its own subscribers (per spec §7.5).

test('subscribe aggregates external signals from sub-drivers', async () => {
  let emitExternal: ((signal: ChangeSignal) => void) | null = null;
  const stub: Driver = {
    name: 'stub',
    async get() {
      return undefined;
    },
    async set() {},
    async del() {},
    async has() {
      return false;
    },
    async keys() {
      return [];
    },
    available() {
      return true;
    },
    subscribe(_key, fn) {
      emitExternal = fn;
      return () => {
        emitExternal = null;
      };
    },
  };
  const fb = fallbackDriver([stub, memoryDriver()]);
  const signals: ChangeSignal[] = [];
  const unsub = fb.subscribe!('k', (s) => signals.push(s));

  // Simulate a cross-tab external write on the stub driver.
  expect(emitExternal).not.toBeNull();
  emitExternal!({ key: 'k', op: 'set', source: 'external' });

  expect(signals).toContainEqual({ key: 'k', op: 'set', source: 'external' });
  unsub();
  fb.dispose!();
});

// A self signal coming from a sub-driver must NOT be forwarded (fallback emits
// its own self once), so only external signals pass through aggregation.
test('subscribe does not forward sub-driver self signals (only external)', async () => {
  let emitSelf: ((signal: ChangeSignal) => void) | null = null;
  const stub: Driver = {
    name: 'stub',
    async get() {
      return undefined;
    },
    async set() {},
    async del() {},
    async has() {
      return false;
    },
    async keys() {
      return [];
    },
    available() {
      return true;
    },
    subscribe(_key, fn) {
      emitSelf = fn;
      return () => {
        emitSelf = null;
      };
    },
  };
  const fb = fallbackDriver([stub]);
  const signals: ChangeSignal[] = [];
  const unsub = fb.subscribe!('k', (s) => signals.push(s));

  emitSelf!({ key: 'k', op: 'set', source: 'self' });
  expect(signals).toHaveLength(0);

  unsub();
  fb.dispose!();
});

// ── subscribe: multi-channel dedupe ───────────────────────────────
// Per spec §7.5: if the same physical write arrives from multiple sub-drivers
// (e.g. composeDriver layers both holding the key), the aggregation dedupes —
// fallback emits exactly one external signal to its subscribers.

test('multi-channel dedupe: one external write across multiple sub-drivers yields one signal', async () => {
  let emitA: ((signal: ChangeSignal) => void) | null = null;
  let emitB: ((signal: ChangeSignal) => void) | null = null;
  const mkStub = (name: string, setter: (fn: (s: ChangeSignal) => void) => void): Driver => ({
    name,
    async get() {
      return undefined;
    },
    async set() {},
    async del() {},
    async has() {
      return false;
    },
    async keys() {
      return [];
    },
    available() {
      return true;
    },
    subscribe(_key, fn) {
      setter(fn);
      return () => setter(() => {});
    },
  });
  const fb = fallbackDriver([
    mkStub('a', (fn) => {
      emitA = fn;
    }),
    mkStub('b', (fn) => {
      emitB = fn;
    }),
  ]);
  const signals: ChangeSignal[] = [];
  const unsub = fb.subscribe!('k', (s) => signals.push(s));

  // Same physical write fan-out arrives on both channels.
  emitA!({ key: 'k', op: 'set', source: 'external' });
  emitB!({ key: 'k', op: 'set', source: 'external' });

  expect(signals).toEqual([{ key: 'k', op: 'set', source: 'external' }]);
  unsub();
  fb.dispose!();
});

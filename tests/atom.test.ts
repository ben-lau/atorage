import { atom, defineAtom } from '../src/atom';
import { withDriver, withPlugins, withScope } from '../src/modifiers';
import { memoryDriver } from '../src/drivers/memory';
import { createScope } from '../src/scope';
import { AtomDisposedError, StorageError, ValidationError } from '../src/errors';
import type { AtomPlugin, Driver } from '../src/types';

// ── helpers ──────────────────────────────────────
/** A driver whose set rejects — used to assert fatal-throw + no error event. */
function failingSetDriver(): Driver {
  return {
    name: 'failing-set',
    get: () => Promise.resolve(undefined),
    set: () => Promise.reject(new Error('driver set boom')),
    del: () => Promise.resolve(),
    has: () => Promise.resolve(false),
  };
}

// ── core CRUD ────────────────────────────────────
describe('atom core CRUD', () => {
  it('set and get round-trip', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    await a.set('hello');
    expect(await a.get()).toBe('hello');
    a.dispose();
  });

  it('get returns undefined for missing key', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    expect(await a.get()).toBeUndefined();
    a.dispose();
  });

  it('has returns false for missing, true after set', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    expect(await a.has()).toBe(false);
    await a.set('x');
    expect(await a.has()).toBe(true);
    a.dispose();
  });

  it('del removes value', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    await a.set('x');
    await a.del();
    expect(await a.get()).toBeUndefined();
    expect(await a.has()).toBe(false);
    a.dispose();
  });

  it('set(undefined) throws ValidationError (use del to remove)', async () => {
    const a = atom<string | undefined>('k', withDriver(memoryDriver()));
    try {
      const thrown = await a.set(undefined).catch((e: unknown) => e);
      expect(thrown).toBeInstanceOf(ValidationError);
      expect((thrown as ValidationError).key).toBe('k');
      expect((thrown as ValidationError).value).toBeUndefined();
    } finally {
      a.dispose();
    }
  });

  it('no driver throws on get', async () => {
    const a = atom<string>('k');
    await expect(a.get()).rejects.toThrow(StorageError);
    a.dispose();
  });

  it('no driver throws on set', async () => {
    const a = atom<string>('k');
    await expect(a.set('x')).rejects.toThrow(StorageError);
    a.dispose();
  });

  it('atom has readonly key', () => {
    const a = atom<string>('mykey', withDriver(memoryDriver()));
    expect(a.key).toBe('mykey');
    a.dispose();
  });

  it('get always does I/O (no memory cache between calls)', async () => {
    const d = memoryDriver();
    const a = atom<string>('k', withDriver(d));
    await a.set('first');
    // Externally mutate the driver store via a second atom on the same driver.
    const b = atom<string>('k', withDriver(d));
    await b.set('second');
    // a.get must reflect the new value — it does NOT cache 'first'.
    expect(await a.get()).toBe('second');
    a.dispose();
    b.dispose();
  });
});

// ── dispose ──────────────────────────────────────
describe('atom dispose', () => {
  it('dispose makes atom throw on get', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    a.dispose();
    await expect(a.get()).rejects.toThrow(AtomDisposedError);
  });

  it('dispose makes atom throw on set', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    a.dispose();
    await expect(a.set('x')).rejects.toThrow(AtomDisposedError);
  });

  it('dispose makes atom throw on del', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    a.dispose();
    await expect(a.del()).rejects.toThrow(AtomDisposedError);
  });

  it('dispose is idempotent', () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    a.dispose();
    expect(() => a.dispose()).not.toThrow();
  });

  it('dispose unregisters from driver (no signals after dispose)', async () => {
    const d = memoryDriver();
    const a = atom<string>('k', withDriver(d));
    const listener = vi.fn();
    a.addEventListener('change', listener);
    a.dispose();
    // a second atom writing the same key must not wake the disposed atom.
    const b = atom<string>('k', withDriver(d));
    await b.set('post-dispose');
    await new Promise((r) => setTimeout(r, 10));
    expect(listener).not.toHaveBeenCalled();
    b.dispose();
  });
});

// ── events ───────────────────────────────────────
describe('atom events', () => {
  it('set fires change event with source self', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    const listener = vi.fn();
    a.addEventListener('change', listener);

    await a.set('x');

    expect(listener).toHaveBeenCalledOnce();
    const event = listener.mock.calls[0]![0] as CustomEvent;
    expect(event.detail).toEqual({ value: 'x', source: 'self' });
    a.dispose();
  });

  it('two same-value writes both fire change (no content dedupe)', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    const listener = vi.fn();
    a.addEventListener('change', listener);

    await a.set('same');
    await a.set('same');

    expect(listener).toHaveBeenCalledTimes(2);
    a.dispose();
  });

  it('del fires delete event with source self', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    await a.set('x');
    const listener = vi.fn();
    a.addEventListener('delete', listener);

    await a.del();

    expect(listener).toHaveBeenCalledOnce();
    const event = listener.mock.calls[0]![0] as CustomEvent;
    expect(event.detail).toEqual({ source: 'self' });
    a.dispose();
  });

  it('cross-instance: peer atom receives change via driver self signal', async () => {
    const d = memoryDriver();
    const a = atom<string>('k', withDriver(d));
    const b = atom<string>('k', withDriver(d));
    const listener = vi.fn();
    b.addEventListener('change', listener);

    await a.set('hello');

    // b receives the driver's source:'self' signal; b._selfWrites === 0 so it
    // dispatches a change (self-echo protection only filters the writer itself).
    await new Promise((r) => setTimeout(r, 10));
    expect(listener).toHaveBeenCalledOnce();
    const event = listener.mock.calls[0]![0] as CustomEvent;
    expect(event.detail.value).toBe('hello');
    a.dispose();
    b.dispose();
  });

  it('writer atom ignores its own self signal (no double change)', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    const listener = vi.fn();
    a.addEventListener('change', listener);

    await a.set('once');

    // Exactly one change: dispatched in the set path. The driver's self signal
    // back to a is ignored because _selfWrites > 0 at emit time.
    expect(listener).toHaveBeenCalledOnce();
    a.dispose();
  });

  it('listener throwing does not break set (atom layer swallows)', async () => {
    const a = atom<string>('k', withDriver(memoryDriver()));
    // The listener throws VERBATIM (no inner try/catch) so the throw genuinely
    // reaches Node's EventTarget machinery. This is the same unavoidable
    // vitest 4.1.10 uncaught-exception noise documented in
    // tests/core/dispatch.test.ts ("listener throwing does not affect dispatch"):
    // Node's kHybridDispatch reports the throw as a process uncaught exception
    // and dispatchEvent does NOT throw, so EventDispatcher._safeDispatch cannot
    // catch it. The noise is NOT a test failure. Silencing it (swallowing inside
    // the listener) would make this test vacuous. Kept honest, per Task 4's
    // precedent. The two assertions below are the load-bearing checks: set
    // resolves and the value persists despite the throwing listener.
    a.addEventListener('change', () => {
      throw new Error('listener boom');
    });

    await expect(a.set('x')).resolves.toBeUndefined();
    expect(await a.get()).toBe('x');
    a.dispose();
  });
});

// ── plugin hooks ─────────────────────────────────
describe('atom plugin hooks', () => {
  it('beforeWrite can transform value', async () => {
    const shared = memoryDriver();
    const upper: AtomPlugin<string> = {
      name: 'upper',
      beforeWrite(value) {
        return value.toUpperCase();
      },
    };
    const a = atom<string>('k', withDriver(shared), withPlugins(upper));
    await a.set('hello');
    a.dispose();

    const raw = await shared.get('k');
    expect(raw).toEqual({ $v: 'HELLO' });
  });

  it('afterRead can transform value', async () => {
    const addSuffix: AtomPlugin<string> = {
      name: 'suffix',
      afterRead(raw) {
        return raw !== undefined ? `${raw}!` : undefined;
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(addSuffix));
    await a.set('hi');
    expect(await a.get()).toBe('hi!');
    a.dispose();
  });

  it('beforeWrite throwing blocks set (fatal, no error event)', async () => {
    const validator: AtomPlugin<string> = {
      name: 'validator',
      beforeWrite(value) {
        if (value === 'bad') throw new ValidationError('bad value', 'k', value);
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(validator));
    const errorListener = vi.fn();
    a.addEventListener('error', errorListener);

    await a.set('good');
    await expect(a.set('bad')).rejects.toThrow(ValidationError);
    // value unchanged
    expect(await a.get()).toBe('good');
    // fatal throw must NOT fire an error event
    expect(errorListener).not.toHaveBeenCalled();
    a.dispose();
  });

  it('beforeRead can short-circuit (escape hatch, skips driver)', async () => {
    const offline: AtomPlugin<string> = {
      name: 'offline',
      beforeRead() {
        return 'cached-fallback';
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(offline));
    expect(await a.get()).toBe('cached-fallback');
    a.dispose();
  });

  it('plugin priority controls hook order (ascending)', async () => {
    const order: string[] = [];
    const first: AtomPlugin<string> = {
      name: 'first',
      priority: 0,
      beforeWrite(v) {
        order.push('first');
        return v;
      },
    };
    const second: AtomPlugin<string> = {
      name: 'second',
      priority: 10,
      beforeWrite(v) {
        order.push('second');
        return v;
      },
    };
    // second declared first, but first has lower priority → runs first
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(second, first));
    await a.set('x');
    expect(order).toEqual(['first', 'second']);
    a.dispose();
  });

  it('equal priority is stable (declaration order preserved)', async () => {
    const order: string[] = [];
    const make = (name: string): AtomPlugin<string> => ({
      name,
      beforeWrite(v) {
        order.push(name);
        return v;
      },
    });
    const a = atom<string>(
      'k',
      withDriver(memoryDriver()),
      withPlugins(make('a'), make('b'), make('c')),
    );
    await a.set('x');
    expect(order).toEqual(['a', 'b', 'c']);
    a.dispose();
  });

  it('meta namespacing isolates plugins (per-plugin ctx.meta bound by name)', async () => {
    const seenMeta: Record<string, unknown> = {};
    const ttl: AtomPlugin<string> = {
      name: 'ttl',
      beforeWrite(value, ctx) {
        ctx.meta.set({ exp: 123 });
        return value;
      },
      afterRead(raw, ctx) {
        seenMeta.ttl = ctx.meta.get();
        return raw;
      },
    };
    const enc: AtomPlugin<string> = {
      name: 'encrypt',
      beforeWrite(value, ctx) {
        ctx.meta.set({ alg: 'AES' });
        return value;
      },
      afterRead(raw, ctx) {
        seenMeta.encrypt = ctx.meta.get();
        return raw;
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(ttl, enc));
    await a.set('x');
    await a.get();

    expect(seenMeta.ttl).toEqual({ exp: 123 });
    expect(seenMeta.encrypt).toEqual({ alg: 'AES' });
    a.dispose();
  });

  it('afterWrite observer fires after driver write', async () => {
    const seen: string[] = [];
    const obs: AtomPlugin<string> = {
      name: 'obs',
      afterWrite(value) {
        seen.push(value);
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(obs));
    await a.set('v1');
    await a.set('v2');
    expect(seen).toEqual(['v1', 'v2']);
    a.dispose();
  });

  it('beforeDelete/afterDelete fire on del', async () => {
    const log: string[] = [];
    const p: AtomPlugin<string> = {
      name: 'del-obs',
      beforeDelete() {
        log.push('before');
      },
      afterDelete() {
        log.push('after');
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(p));
    await a.set('x');
    await a.del();
    expect(log).toEqual(['before', 'after']);
    a.dispose();
  });

  it('beforeDelete throwing blocks del (fatal)', async () => {
    const p: AtomPlugin<string> = {
      name: 'guard',
      beforeDelete() {
        throw new Error('no delete');
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(p));
    await a.set('x');
    await expect(a.del()).rejects.toThrow('no delete');
    // value still present
    expect(await a.has()).toBe(true);
    a.dispose();
  });
});

// ── error model (throw vs event) ─────────────────
describe('atom error separation', () => {
  it('driver all-fail throws to caller (fatal, no error event)', async () => {
    const a = atom<string>('k', withDriver(failingSetDriver()));
    const errorListener = vi.fn();
    a.addEventListener('error', errorListener);

    await expect(a.set('x')).rejects.toThrow('driver set boom');
    expect(errorListener).not.toHaveBeenCalled();
    a.dispose();
  });

  it('reportError fires error event but operation continues (non-fatal)', async () => {
    const reporter: AtomPlugin<string> = {
      name: 'reporter',
      afterWrite(_value, ctx) {
        ctx.reportError(new Error('suspicious write'));
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(reporter));
    const errorListener = vi.fn();
    a.addEventListener('error', errorListener);

    await a.set('x'); // does not throw
    expect(await a.get()).toBe('x');
    expect(errorListener).toHaveBeenCalledOnce();
    const event = errorListener.mock.calls[0]![0] as CustomEvent;
    expect((event.detail as { error: Error }).error.message).toBe('suspicious write');
    a.dispose();
  });

  it('onError hook fires for collected errors in priority order', async () => {
    const seen: string[] = [];
    const first: AtomPlugin<string> = {
      name: 'first',
      priority: 0,
      onError(err) {
        seen.push(`first:${err.message}`);
      },
    };
    const second: AtomPlugin<string> = {
      name: 'second',
      priority: 10,
      afterWrite(_v, ctx) {
        ctx.reportError(new Error('reported'));
      },
      onError(err) {
        seen.push(`second:${err.message}`);
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(second, first));
    await a.set('x');
    expect(seen).toEqual(['first:reported', 'second:reported']);
    a.dispose();
  });

  it('onError hook throwing is swallowed (observer must not break operation)', async () => {
    const bomb: AtomPlugin<string> = {
      name: 'bomb',
      afterWrite(_v, ctx) {
        ctx.reportError(new Error('reported'));
      },
      onError() {
        throw new Error('onError boom');
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(bomb));
    await expect(a.set('x')).resolves.toBeUndefined();
    expect(await a.get()).toBe('x');
    a.dispose();
  });
});

// ── scope integration ────────────────────────────
describe('atom scope integration', () => {
  it('scope prefixes the atom key', async () => {
    const s = createScope('auth');
    const a = atom<string>('token', withScope(s), withDriver(memoryDriver()));
    expect(a.key).toBe('auth:token');
    a.dispose();
    s.dispose();
  });

  it('nested scope prefixes compose', () => {
    const parent = createScope('app');
    const child = createScope('session', parent);
    const a = atom<string>('token', withScope(child), withDriver(memoryDriver()));
    expect(a.key).toBe('app:session:token');
    a.dispose();
    parent.dispose();
    child.dispose();
  });

  it('scope.clear runs the atom cleaner (del)', async () => {
    const d = memoryDriver();
    const s = createScope('auth');
    const a = atom<string>('token', withScope(s), withDriver(d));
    await a.set('xyz');
    expect(await d.has('auth:token')).toBe(true);

    const result = await s.clear();
    expect(result.errors).toEqual([]);
    await new Promise((r) => setTimeout(r, 10));
    expect(await d.has('auth:token')).toBe(false);
    a.dispose();
    s.dispose();
  });

  it('scope.dispose({destroyAtoms:true}) runs cleaners', async () => {
    const d = memoryDriver();
    const s = createScope('auth');
    const a = atom<string>('token', withScope(s), withDriver(d));
    await a.set('xyz');

    s.dispose({ destroyAtoms: true });
    await new Promise((r) => setTimeout(r, 10));
    expect(await d.has('auth:token')).toBe(false);
    a.dispose();
  });

  it('scope.dispose without destroyAtoms does NOT clear data', async () => {
    const d = memoryDriver();
    const s = createScope('auth');
    const a = atom<string>('token', withScope(s), withDriver(d));
    await a.set('xyz');

    s.dispose();
    await new Promise((r) => setTimeout(r, 10));
    expect(await d.has('auth:token')).toBe(true);
    a.dispose();
  });

  it('atom.dispose unregisters its scope cleaner (later scope.clear is no-op for it)', async () => {
    const d = memoryDriver();
    const s = createScope('auth');
    const a = atom<string>('token', withScope(s), withDriver(d));
    await a.set('xyz');
    a.dispose(); // unregister cleaner

    const result = await s.clear();
    expect(result.errors).toEqual([]);
    // data untouched because cleaner was unregistered
    await new Promise((r) => setTimeout(r, 10));
    expect(await d.has('auth:token')).toBe(true);
    s.dispose();
  });
});

// ── plugin registration guards ───────────────────
describe('atom plugin guards', () => {
  it('two same-name plugins throw at construction (namespace collision)', () => {
    const p1: AtomPlugin<string> = { name: 'dup' };
    const p2: AtomPlugin<string> = { name: 'dup' };
    expect(() => atom<string>('k', withDriver(memoryDriver()), withPlugins(p1, p2))).toThrow(
      StorageError,
    );
  });
});

// ── ctx side-effect methods (spec §9.4) ───────────
describe('atom ctx side-effects (deleteSelf/writeSelf/deferWrite)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('deleteSelf (from afterRead) schedules a del after the get pipeline', async () => {
    // ttl-style: afterRead calls ctx.deleteSelf(). get returns; then a del fires
    // + delete event. Awaiting would re-enter del = undefined behavior (spec §9.4).
    const ttl: AtomPlugin<string> = {
      name: 'ttl',
      afterRead(_raw, ctx) {
        ctx.deleteSelf();
        return undefined;
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(ttl));
    const deleteListener = vi.fn();
    a.addEventListener('delete', deleteListener);
    await a.set('x');

    // get triggers afterRead → deleteSelf (scheduled, not yet fired).
    await a.get();
    expect(deleteListener).not.toHaveBeenCalled();

    // Flush the macrotask: the scheduled del runs AFTER the get pipeline returned.
    await vi.advanceTimersByTimeAsync(0);
    expect(deleteListener).toHaveBeenCalledOnce();
    expect(await a.has()).toBe(false);
    a.dispose();
  });

  it('writeSelf (from afterRead) schedules a set after the get pipeline', async () => {
    // versioned-style: afterRead migrates and calls ctx.writeSelf(migrated).
    // get returns the migrated value; then a set fires + change event.
    const versioned: AtomPlugin<string> = {
      name: 'versioned',
      afterRead(raw, ctx) {
        if (raw === 'v1') {
          ctx.writeSelf('v2');
        }
        return raw;
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(versioned));
    await a.set('v1');
    // Attach the listener AFTER the initial set so only the deferred set counts.
    const changeListener = vi.fn();
    a.addEventListener('change', changeListener);

    // get triggers afterRead → writeSelf('v2') (scheduled, not yet fired).
    expect(await a.get()).toBe('v1');
    expect(changeListener).not.toHaveBeenCalled();

    // Flush: scheduled set runs after the get pipeline returned.
    await vi.advanceTimersByTimeAsync(0);
    expect(changeListener).toHaveBeenCalledOnce();
    const event = changeListener.mock.calls[0]![0] as CustomEvent;
    expect(event.detail).toEqual({ value: 'v2', source: 'self' });
    expect(await a.get()).toBe('v2');
    a.dispose();
  });

  it('deferWrite(ms) (from beforeWrite) schedules a delayed set', async () => {
    // debounce-style: beforeWrite calls ctx.deferWrite(ms). The current set's
    // value is captured; ms later a set fires + change event.
    const calls: string[] = [];
    const debounce: AtomPlugin<string> = {
      name: 'debounce',
      beforeWrite(value, ctx) {
        calls.push(`beforeWrite:${value}`);
        ctx.deferWrite(50);
        return value;
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(debounce));
    const changeListener = vi.fn();
    a.addEventListener('change', changeListener);

    // The immediate set writes the driver and fires change (deferWrite only
    // schedules an additional delayed write; short-circuiting the immediate
    // write is the debounce plugin's job, not atom.ts's — spec §9.4).
    await a.set('first');
    expect(calls).toEqual(['beforeWrite:first']);
    expect(changeListener).toHaveBeenCalledOnce();

    // Before ms elapses: no second write.
    await vi.advanceTimersByTimeAsync(49);
    expect(changeListener).toHaveBeenCalledOnce();

    // At ms: the deferred set fires.
    await vi.advanceTimersByTimeAsync(1);
    expect(changeListener).toHaveBeenCalledTimes(2);
    const event = changeListener.mock.calls[1]![0] as CustomEvent;
    expect(event.detail).toEqual({ value: 'first', source: 'self' });
    a.dispose();
  });

  it('side-effect methods return void (fire-and-forget, not awaitable)', async () => {
    const seen: unknown[] = [];
    let wrote = false;
    let read = false;
    const probe: AtomPlugin<string> = {
      name: 'probe',
      beforeWrite(value, ctx) {
        if (!wrote) {
          wrote = true;
          seen.push(ctx.deferWrite(0));
        }
        return value;
      },
      afterRead(_raw, ctx) {
        if (!read) {
          read = true;
          seen.push(ctx.deleteSelf());
          seen.push(ctx.writeSelf('x'));
        }
        return undefined;
      },
    };
    const a = atom<string>('k', withDriver(memoryDriver()), withPlugins(probe));
    await a.set('v');
    await a.get();
    // Every side-effect method returns undefined — plugins cannot await them.
    expect(seen.every((r) => r === undefined)).toBe(true);
    // Drain scheduled timers (gated, so no recursion) before dispose.
    await vi.runAllTimersAsync();
    a.dispose();
  });
});

// ── defineAtom ───────────────────────────────────
describe('defineAtom', () => {
  it('defineAtom presets modifiers and merges more at call', async () => {
    const d = memoryDriver();
    const presetToken = defineAtom<string>(withDriver(d));
    const a = presetToken('session');
    await a.set('v');
    expect(await a.get()).toBe('v');
    expect(a.key).toBe('session');
    a.dispose();
  });

  it('defineAtom presets plugins too', async () => {
    const upper: AtomPlugin<string> = {
      name: 'upper',
      beforeWrite(v) {
        return v.toUpperCase();
      },
    };
    const shared = memoryDriver();
    const makeUpperAtom = defineAtom<string>(withDriver(shared), withPlugins(upper));
    const a = makeUpperAtom('k');
    await a.set('hi');
    a.dispose();
    const raw = await shared.get('k');
    expect(raw).toEqual({ $v: 'HI' });
  });
});

import type {
  Atom,
  AtomConfig,
  AtomModifier,
  AtomPlugin,
  ChangeSignal,
  DelCtx,
  Driver,
  ReadCtx,
  Scope,
  WriteCtx,
} from './types';
import { AtomDisposedError, StorageError, ValidationError } from './errors';
import { createNamespacedMeta, unwrap, wrap } from './core/wrap';
import { EventDispatcher } from './core/dispatch';

let atomIdCounter = 0;

function createEmptyConfig<T>(): AtomConfig<T> {
  return { driver: null, scope: null, plugins: [] };
}

/**
 * Sort plugins by priority ascending (lower priority number runs first).
 * Stable for equal priority (preserves declaration order) because
 * Array.prototype.sort is stable in modern engines and we copy first.
 * (spec §6.1 / §10.2: same hook ordered by priority, default 0.)
 */
function sortPlugins<T>(plugins: AtomPlugin<T>[]): AtomPlugin<T>[] {
  return [...plugins].sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0));
}

/**
 * AtomImpl — the heart of atorage.
 *
 * Layering (spec §5):
 *   get:  beforeRead (may short-circuit) → driver.get → afterRead (may transform)
 *   set:  beforeWrite (may transform) → driver.set → afterWrite (observe) → change
 *   del:  beforeDelete → driver.del → afterDelete (observe) → delete
 *
 * Concurrency / self-echo (spec §7.1, §9.3):
 *   The atom subscribes to its driver's signals. When the atom itself calls
 *   set()/del(), the driver emits a source:'self' signal SYNCHRONOUSLY inside
 *   the async body, before set/del resolve (Task 5 locked this). The atom must
 *   ignore its OWN self-signals — it already fires change/delete inside the
 *   set/del path, so honouring the echo would double-fire. We use a COUNTER
 *   `_selfWrites` (not a boolean flag): increment before awaiting driver.set/del,
 *   decrement in finally. A boolean is unsafe under interleaved concurrent set
 *   calls — one finally would clear another in-flight set's flag and let its
 *   echo through (review round 3). JS is single-threaded so ++/-- are atomic.
 *   In _onSignal: `source === 'self' && _selfWrites > 0` → ignore.
 *
 * Errors (spec §9.2):
 *   throw = fatal (caller handles, NO error event): validate throws, driver
 *   all-fail, set(undefined), using a disposed atom.
 *   error event = non-fatal (observer): ctx.reportError collects errors; the
 *   operation continues, then onError hooks fire (priority order) and the
 *   'error' event dispatches. Hook throws are fatal (propagate to caller).
 *
 * Events (spec §9.3, Task 4):
 *   EventDispatcher is a PURE FORWARDER — no content dedupe (two same-value
 *   writes both fire), no flush. Self-echo protection lives HERE via the
 *   _selfWrites counter, not in the dispatcher. The atom extends EventTarget;
 *   the dispatcher forwards change/delete/error to it.
 */
class AtomImpl<T> extends EventTarget implements Atom<T> {
  readonly key: string;
  private readonly _atomId: string;
  private readonly _driver: Driver | null;
  private readonly _plugins: AtomPlugin<T>[];
  private _disposed = false;
  private readonly _dispatcher: EventDispatcher;
  private _scopeCleanup: (() => void) | null = null;
  private _driverUnsub: (() => void) | null = null;
  // self-echo protection counter (spec §7.1) — see class doc.
  private _selfWrites = 0;
  // debounce state (spec §9.4: deferWrite schedules a delayed set that writes
  // directly to the driver, bypassing the plugin pipeline to avoid re-entrancy).
  private _debouncedTimer: ReturnType<typeof setTimeout> | null = null;
  private _debouncedValue: T | null = null;
  private _debouncedMeta: Record<string, Record<string, unknown>> | null = null;

  constructor(key: string, ...modifiers: AtomModifier<T>[]) {
    super();
    this._atomId = `atom_${++atomIdCounter}`;

    let config = createEmptyConfig<T>();
    for (const mod of modifiers) {
      config = mod(config);
    }

    this._driver = config.driver;
    this._plugins = sortPlugins(config.plugins);

    // spec §8.4: two same-name plugins would collide on the meta namespace.
    this._assertUniquePluginNames();

    // scope: derive prefixed key and register a cleaner (the atom's del) so
    // scope.clear / scope.dispose({destroyAtoms:true}) can remove this atom's
    // data without the scope reaching into the driver layer (spec §9.1).
    let finalKey = key;
    if (config.scope) {
      const scope: Scope = config.scope;
      finalKey = scope.prefix ? `${scope.prefix}:${key}` : key;
      this._scopeCleanup = scope._register(() => {
        if (this._disposed) return Promise.resolve();
        // The cleaner is the atom's own del — fire-and-forget from the scope's
        // perspective on the dispose path; awaited on the clear path.
        return this.del();
      });
    }
    this.key = finalKey;

    this._dispatcher = new EventDispatcher(this, this.key);

    // Subscribe to driver signals so peer atoms (and external writes routed
    // through the driver) propagate as change/delete events here.
    if (this._driver?.subscribe) {
      this._driverUnsub = this._driver.subscribe(this.key, (signal) => this._onSignal(signal));
    }
  }

  // ── Public API ──────────────────────────────────

  async get(): Promise<T | undefined> {
    this._ensureAlive();
    const errors: Error[] = [];
    const metaStore: Record<string, Record<string, unknown>> = {};

    // beforeRead — may short-circuit (escape hatch, spec §6.2). A plugin
    // returning a non-undefined value skips the driver and afterRead.
    for (const plugin of this._plugins) {
      if (!plugin.beforeRead) continue;
      const ctx = this._readCtx(plugin.name, {}, errors);
      const result = await plugin.beforeRead(ctx);
      if (result !== undefined) {
        this._emitCollected(errors);
        return result as T | undefined;
      }
    }

    // driver is truth — always I/O, no memory cache (spec §1, peek deleted).
    const raw = await this._requireDriver().get(this.key);
    const { value, meta } = unwrap(raw);
    Object.assign(metaStore, meta);

    // afterRead — observers/transformers, may rewrite the value.
    // The result is always assigned to currentValue. Plugins that only
    // observe MUST return raw (or the current value) to avoid clobbering
    // it (i.e. `return raw` in afterRead). A plugin may return undefined
    // to signal "this value should be treated as not found" (e.g. TTL
    // expiry, spec §6.2).
    let currentValue = value as T | undefined;
    for (const plugin of this._plugins) {
      if (!plugin.afterRead) continue;
      const ctx = this._readCtx(plugin.name, metaStore, errors);
      currentValue = (await plugin.afterRead(currentValue, ctx)) as T | undefined;
    }

    this._emitCollected(errors);
    return currentValue;
  }

  async set(value: T): Promise<void> {
    this._ensureAlive();
    // set(undefined) is an invalid-value error — use del() to remove (spec §9.2).
    // ValidationError (Task 2) carries key + value; the brief's StorageError was
    // a brief-authoring slip (spec §9.2 only says "set(undefined) 抛错").
    if (value === undefined) {
      throw new ValidationError(
        `Cannot set undefined — use del() to remove "${this.key}"`,
        this.key,
        undefined,
      );
    }

    const errors: Error[] = [];
    const metaStore: Record<string, Record<string, unknown>> = {};

    // Shared deferred-write state (spec §9.4). Any plugin may call
    // ctx.deferWrite(ms) in beforeWrite to request a delayed driver write
    // that bypasses the immediate write. Multiple calls coalesce — the last
    // value + ms win.
    let deferredMs: number | null = null;
    const deferredState = {
      deferWrite: (ms: number) => {
        deferredMs = ms;
      },
    };

    // beforeWrite — may transform the value (chain through plugins).
    let currentValue: T = value;
    for (const plugin of this._plugins) {
      if (!plugin.beforeWrite) continue;
      const ctx = this._writeCtx(plugin.name, metaStore, errors, currentValue, deferredState);
      const result = await plugin.beforeWrite(currentValue, ctx);
      if (result !== undefined) {
        const next: T = result as unknown as T;
        currentValue = next;
      }
    }

    // If any plugin requested a deferred write, skip the immediate driver
    // write and schedule a direct write after ms (spec §9.4). This bypasses
    // the plugin pipeline to avoid re-entrancy.
    if (deferredMs !== null) {
      this._scheduleDebouncedSet(currentValue, metaStore, deferredMs, errors);
      return;
    }

    // Write to the driver. The counter guards the synchronous self-signal the
    // driver emits inside its async body (spec §7.1, Task 5 contract).
    const raw = wrap(currentValue, metaStore);
    this._selfWrites++;
    try {
      await this._requireDriver().set(this.key, raw);
    } finally {
      this._selfWrites--;
    }

    // afterWrite — observers. A throw here is fatal (spec §9.2: hook throws
    // block), so it propagates and the change event below is skipped.
    for (const plugin of this._plugins) {
      if (!plugin.afterWrite) continue;
      const ctx = this._writeCtx(plugin.name, metaStore, errors, currentValue, undefined);
      await plugin.afterWrite(currentValue, ctx);
    }

    // Dispatch change (self) — no content dedupe (spec §9.3).
    this._dispatcher.dispatchChange(currentValue, 'self');
    this._emitCollected(errors);
  }

  async del(): Promise<void> {
    this._ensureAlive();

    const errors: Error[] = [];

    // beforeDelete — may block the delete by throwing (fatal).
    for (const plugin of this._plugins) {
      if (!plugin.beforeDelete) continue;
      const ctx = this._delCtx(errors);
      await plugin.beforeDelete(ctx);
    }

    // Driver delete — counter guards the synchronous self-del signal.
    this._selfWrites++;
    try {
      await this._requireDriver().del(this.key);
    } finally {
      this._selfWrites--;
    }

    // afterDelete — observers. Throws are fatal (propagate).
    for (const plugin of this._plugins) {
      if (!plugin.afterDelete) continue;
      const ctx = this._delCtx(errors);
      await plugin.afterDelete(ctx);
    }

    this._dispatcher.dispatchDelete('self');
    this._emitCollected(errors);
  }

  async has(): Promise<boolean> {
    this._ensureAlive();
    return this._requireDriver().has(this.key);
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;

    // Cancel any pending debounced write — a disposed atom must never
    // fire a late write to the driver (spec §9.4).
    if (this._debouncedTimer) {
      clearTimeout(this._debouncedTimer);
      this._debouncedTimer = null;
    }
    this._debouncedValue = null;
    this._debouncedMeta = null;

    // Stop receiving driver signals — a disposed atom must not wake on peer
    // writes (and must not double-del via a late signal).
    if (this._driverUnsub) {
      this._driverUnsub();
      this._driverUnsub = null;
    }
    // Unregister the scope cleaner so a later scope.clear does not invoke
    // del() on a disposed atom (which would throw AtomDisposedError).
    if (this._scopeCleanup) {
      this._scopeCleanup();
      this._scopeCleanup = null;
    }
  }

  // ── Internal ────────────────────────────────────

  private _ensureAlive(): void {
    if (this._disposed) {
      throw new AtomDisposedError(this.key);
    }
  }

  private _requireDriver(): Driver {
    if (!this._driver) {
      throw new StorageError(`Atom "${this.key}" has no driver. Did you forget withDriver()?`);
    }
    return this._driver;
  }

  private _assertUniquePluginNames(): void {
    const seen = new Set<string>();
    for (const p of this._plugins) {
      if (seen.has(p.name)) {
        throw new StorageError(
          `Duplicate plugin name "${p.name}" on atom — namespaced meta would collide (spec §8.4).`,
        );
      }
      seen.add(p.name);
    }
  }

  private _readCtx(
    pluginName: string,
    store: Record<string, Record<string, unknown>>,
    errors: Error[],
  ): ReadCtx<T> {
    return {
      key: this.key,
      atomId: this._atomId,
      meta: createNamespacedMeta(pluginName, store),
      reportError: (err: Error) => {
        errors.push(err);
      },
      // fire-and-forget — must not be awaited by plugins (spec §9.4).
      deleteSelf: () => {
        setTimeout(() => {
          void this.del();
        }, 0);
      },
      // fire-and-forget — must not be awaited by plugins (spec §9.4).
      writeSelf: (v: T) => {
        setTimeout(() => {
          void this.set(v);
        }, 0);
      },
    };
  }

  private _writeCtx(
    pluginName: string,
    store: Record<string, Record<string, unknown>>,
    errors: Error[],
    value: T,
    deferredState?: { deferWrite: (ms: number) => void },
  ): WriteCtx<T> {
    return {
      key: this.key,
      atomId: this._atomId,
      meta: createNamespacedMeta(pluginName, store),
      reportError: (err: Error) => {
        errors.push(err);
      },
      // fire-and-forget — must not be awaited by plugins (spec §9.4).
      deleteSelf: () => {
        setTimeout(() => {
          void this.del();
        }, 0);
      },
      // fire-and-forget — must not be awaited by plugins (spec §9.4).
      writeSelf: (v: T) => {
        setTimeout(() => {
          void this.set(v);
        }, 0);
      },
      // fire-and-forget — must not be awaited by plugins (spec §9.4).
      // When called via the shared deferredState, it signals the set() method
      // to skip the immediate driver write and instead schedule a delayed
      // direct write via _scheduleDebouncedSet.
      deferWrite: deferredState
        ? (ms: number) => deferredState.deferWrite(ms)
        : (ms: number) => {
            // Fallback: schedule a full set() call (used outside the shared
            // deferred scope, e.g., afterWrite — should be rare). This path
            // re-enters the plugin pipeline; callers must ensure it's safe.
            setTimeout(() => {
              void this.set(value);
            }, ms);
          },
    };
  }

  private _delCtx(errors: Error[]): DelCtx {
    return {
      key: this.key,
      atomId: this._atomId,
      reportError: (err: Error) => {
        errors.push(err);
      },
      // fire-and-forget — must not be awaited by plugins (spec §9.4).
      deleteSelf: () => {
        setTimeout(() => {
          void this.del();
        }, 0);
      },
    };
  }

  /**
   * Flush collected non-fatal errors: fire each plugin's onError hook (priority
   * order, swallowing hook throws — an observer must not break the operation),
   * then dispatch the 'error' event for each. (spec §9.2: reportError = event
   * only, non-fatal; §6.1: onError observes errors.)
   */
  private _emitCollected(errors: Error[]): void {
    if (errors.length === 0) return;
    const hookCtx = { key: this.key, atomId: this._atomId };
    for (const err of errors) {
      for (const plugin of this._plugins) {
        if (!plugin.onError) continue;
        try {
          plugin.onError(err, hookCtx);
        } catch {
          // An observer hook throwing must not abort error flushing.
        }
      }
      this._dispatcher.dispatchError(err);
    }
  }

  /**
   * Schedule a debounced write (spec §9.4). Writes directly to the driver
   * bypassing the plugin pipeline to avoid re-entrancy. Coalesces multiple
   * calls — only the latest value is written after the last call's delay.
   */
  private _scheduleDebouncedSet(
    value: T,
    metaStore: Record<string, Record<string, unknown>>,
    ms: number,
    errors: Error[],
  ): void {
    this._debouncedValue = value;
    this._debouncedMeta = metaStore;

    if (this._debouncedTimer) clearTimeout(this._debouncedTimer);
    this._debouncedTimer = setTimeout(async () => {
      this._debouncedTimer = null;
      if (this._disposed || this._debouncedValue === null) return;

      const v = this._debouncedValue;
      const m = this._debouncedMeta!;
      this._debouncedValue = null;
      this._debouncedMeta = null;

      const raw = wrap(v, m);
      this._selfWrites++;
      try {
        await this._requireDriver().set(this.key, raw);
      } finally {
        this._selfWrites--;
      }
      if (this._disposed) return;
      this._dispatcher.dispatchChange(v, 'self');
      this._emitCollected(errors);
    }, ms);
  }

  /**
   * Driver signal handler. Self-echo protection: ignore our own self-signals
   * (we already dispatched in the set/del path). Peer atoms and external
   * writes propagate as change/delete events. (spec §7.1, §9.3.)
   */
  private _onSignal(signal: ChangeSignal): void {
    if (this._disposed) return;
    if (signal.source === 'self' && this._selfWrites > 0) return;

    if (signal.op === 'del') {
      this._dispatcher.dispatchDelete(signal.source);
      return;
    }
    // 'set' — read the new value from the driver (truth) and forward as change.
    // Best-effort: a failure here is non-fatal (no caller to throw to); route
    // it to the error event so observers see it.
    void this._refreshFromSignal(signal.source);
  }

  private async _refreshFromSignal(source: 'self' | 'external'): Promise<void> {
    if (this._disposed) return;
    try {
      const raw = await this._requireDriver().get(this.key);
      const { value } = unwrap(raw);
      if (this._disposed) return;
      this._dispatcher.dispatchChange(value as T | undefined, source);
    } catch (err) {
      if (this._disposed) return;
      this._dispatcher.dispatchError(err instanceof Error ? err : new Error(String(err)));
    }
  }
}

export function atom<T>(key: string, ...modifiers: AtomModifier<T>[]): Atom<T> {
  return new AtomImpl<T>(key, ...modifiers);
}

export function defineAtom<T>(
  ...preset: AtomModifier<T>[]
): (key: string, ...more: AtomModifier<T>[]) => Atom<T> {
  return (key: string, ...more: AtomModifier<T>[]) => new AtomImpl<T>(key, ...preset, ...more);
}

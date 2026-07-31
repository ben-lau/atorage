import type { ClearResult, Scope } from './types';

/**
 * ScopeImpl — manages ATOMS, not drivers.
 *
 * A scope holds a list of cleaners that registered atoms install via
 * `_register` when they are created against this scope. Each cleaner is
 * the atom's own data-clearing hook (typically `() => atom.del()`), so the
 * scope never reaches into the driver layer directly — it only ever invokes
 * the registered callbacks. This is what makes scope/driver decoupled.
 *
 * `clear()` runs every registered cleaner and collects per-cleaner errors
 * into a `ClearResult`; one cleaner failing never aborts the others.
 * `dispose({ destroyAtoms? })` tears the scope down: when `destroyAtoms` is
 * true the cleaners are invoked (clearing atom data as the atoms go away),
 * then the registry is dropped regardless. After `dispose`, `clear()` and
 * further `dispose()` calls are safe no-ops.
 *
 * The scope has a `name` and a `prefix` derived from `name` (and an optional
 * parent's `prefix`), used by atoms to namespace their storage keys. A scope
 * is a plain object — it is intentionally NOT an EventTarget.
 */
class ScopeImpl implements Scope {
  readonly name: string;
  readonly prefix: string;
  private _cleaners: Array<() => Promise<void>> = [];
  private _disposed = false;

  constructor(name: string, parent?: Scope) {
    this.name = name;
    this.prefix = parent ? `${parent.prefix}:${name}` : name;
  }

  /** @internal */
  _register(cleaner: () => Promise<void>): () => void {
    this._cleaners.push(cleaner);
    return () => {
      const idx = this._cleaners.indexOf(cleaner);
      if (idx >= 0) this._cleaners.splice(idx, 1);
    };
  }

  async clear(): Promise<ClearResult> {
    if (this._disposed) return { errors: [] };
    const results = await Promise.allSettled(this._cleaners.map((fn) => fn()));

    const errors = results
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => (r.reason instanceof Error ? r.reason : new Error(String(r.reason))));

    return { errors };
  }

  dispose(options?: { destroyAtoms?: boolean }): void {
    if (this._disposed) return;
    this._disposed = true;

    if (options?.destroyAtoms) {
      // When atoms are being destroyed, run their cleaners (each atom's
      // `del`) so stored data is removed as the atoms go away. We don't
      // collect errors here: dispose is a synchronous teardown path and a
      // destroyed atom is not expected to throw meaningfully; a failing
      // cleaner is best-effort and should not abort the rest of teardown.
      for (const cleaner of this._cleaners) {
        try {
          const maybe = cleaner();
          // A returned promise is fire-and-forget on the teardown path;
          // we never await here so dispose stays synchronous.
          if (maybe && typeof (maybe as PromiseLike<unknown>).then === 'function') {
            void maybe;
          }
        } catch {
          // Best-effort: one cleaner failing must not abort teardown.
        }
      }
    }

    this._cleaners = [];
  }
}

export function createScope(name: string, parent?: Scope): Scope {
  return new ScopeImpl(name, parent);
}

import type { AtomChangeEventDetail, AtomDeleteEventDetail, AtomErrorEventDetail } from '../types';

/**
 * EventDispatcher — a PURE FORWARDER.
 *
 * It does NOT do content-based dedupe: two same-value writes are both
 * legitimate and must each fire a change event. Self-echo protection
 * (the _selfWrites counter) lives in the atom layer, not here. There is
 * no flush() — events are dispatched synchronously and immediately.
 *
 * The only job: forward change/delete/error events to an EventTarget with
 * the `source` field ('self' | 'external') in the payload. Note that on a
 * standard EventTarget a listener throw is NOT a synchronous exception here
 * and is NOT caught by _safeDispatch: dispatchEvent returns normally and
 * subsequent listeners still run, while Node's internal kHybridDispatch
 * reports the throw as a process uncaught exception. The atom layer is the
 * real sandbox for listener throws; _safeDispatch's try/catch is a defensive
 * belt-and-suspenders guard for a custom EventTarget subclass that overrides
 * dispatchEvent to throw synchronously.
 */
export class EventDispatcher {
  private _target: EventTarget;

  constructor(target: EventTarget, key: string) {
    this._target = target;
    // key is accepted for future debugging/logging; not needed today.
    void key;
  }

  dispatchChange(value: unknown, source: 'self' | 'external'): void {
    // No content dedupe — two same-value legitimate writes both fire.
    // Self-echo protection is the atom layer's job (_selfWrites counter).
    const event = new CustomEvent('change', {
      detail: { value, source } satisfies AtomChangeEventDetail,
    });
    this._safeDispatch(event);
  }

  dispatchDelete(source: 'self' | 'external'): void {
    const event = new CustomEvent('delete', {
      detail: { source } satisfies AtomDeleteEventDetail,
    });
    this._safeDispatch(event);
  }

  dispatchError(error: Error): void {
    const event = new CustomEvent('error', {
      detail: { error } satisfies AtomErrorEventDetail,
    });
    this._safeDispatch(event);
  }

  private _safeDispatch(event: Event): void {
    try {
      this._target.dispatchEvent(event);
    } catch {
      // Defensive guard for a custom EventTarget subclass that overrides
      // dispatchEvent to throw synchronously. Standard listener throws are
      // NOT caught here: on Node's EventTarget, dispatchEvent returns normally
      // (other listeners still run) and the throw is reported by
      // kHybridDispatch as a process uncaught exception — which is why the
      // atom layer is the real sandbox for listener throws.
    }
  }
}

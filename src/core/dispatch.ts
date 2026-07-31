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
 * the `source` field ('self' | 'external') in the payload, and wrap
 * listener errors in try/catch so a throwing listener does not break the
 * operation.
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
      // swallow listener errors — must not affect the operation
    }
  }
}

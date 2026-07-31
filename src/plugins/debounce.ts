import type { AtomPlugin } from '../types';

/**
 * debounce(ms): AtomPlugin
 *
 * Write-coalescing plugin (spec §6.2, §9.4).
 *
 * - `beforeWrite`: calls `ctx.deferWrite(ms)` to request a delayed driver
 *   write. The atom skips the immediate write and instead writes directly
 *   to the driver after `ms` of inactivity. Multiple rapid sets coalesce —
 *   only the last value is persisted. The `change` event fires after the
 *   delayed write, not immediately.
 *
 * Pure observer with no meta storage required.
 */
export function debounce<T = unknown>(ms: number): AtomPlugin<T> {
  return {
    name: 'debounce',

    beforeWrite(_value: T, ctx): void {
      // fire-and-forget — atom schedules a coalesced direct write after ms
      // and skips the immediate driver set (spec §9.4).
      ctx.deferWrite(ms);
    },
  };
}

import type { AtomPlugin, WriteCtx, ReadCtx } from '../types';

export interface TtlOptions {
  /**
   * When true, an expired key is automatically deleted (fire-and-forget via
   * ctx.deleteSelf()) and the 'delete' event fires after the current read
   * pipeline returns. Default: false (lazy expiry — only returns undefined).
   */
  deleteOnExpire?: boolean;
}

/**
 * ttl(duration, options?): AtomPlugin
 *
 * Time-to-live plugin — lazy expiry on read (spec §6.2, §13.5).
 *
 * - `beforeWrite`: stamps `exp = Date.now() + duration` in its meta namespace.
 * - `afterRead`: checks `exp`. If expired, returns `undefined` (not-found).
 *   When `deleteOnExpire` is true, it also schedules a deletion via
 *   `ctx.deleteSelf()` (fire-and-forget, per spec §9.4).
 *
 * No automatic timer — expiry only triggers during `afterRead`.
 */
export function ttl<T = unknown>(duration: number, options?: TtlOptions): AtomPlugin<T> {
  const deleteOnExpire = options?.deleteOnExpire ?? false;

  return {
    name: 'ttl',

    beforeWrite(_value: T, ctx: WriteCtx<T>): void {
      ctx.meta.set({ exp: Date.now() + duration });
    },

    async afterRead(raw: T | undefined, ctx: ReadCtx<T>): Promise<T | undefined> {
      const meta = ctx.meta.get();
      if (!meta || typeof meta.exp !== 'number') return raw;

      if (meta.exp <= Date.now()) {
        // Expired
        if (deleteOnExpire) {
          // fire-and-forget: atom schedules the del after the current
          // read pipeline returns (spec §9.4). Do NOT await.
          void ctx.deleteSelf();
        }
        return undefined; // lazy: return "not found"
      }
      return raw;
    },
  };
}

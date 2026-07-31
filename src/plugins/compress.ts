import type { AtomPlugin, WriteCtx, ReadCtx } from '../types';

export interface CompressOptions {
  /**
   * Compress a JSON string to a compact wire format. May be async.
   * Called during `beforeWrite`.
   */
  compress: (data: string) => Promise<string> | string;
  /**
   * Decompress a wire format back to a JSON string. May be async.
   * Called during `afterRead`.
   */
  decompress: (data: string) => Promise<string> | string;
}

/**
 * compress({ compress, decompress }): AtomPlugin
 *
 * Compression plugin — symmetric with encrypt (spec §6.2).
 *
 * - `beforeWrite`: serializes the value via `JSON.stringify`, compresses it,
 *   sets `{ cmp: 1 }` in its meta namespace, and returns the compressed
 *   string as the new stored value.
 * - `afterRead`: checks `meta.cmp === 1`. If so, decompresses the raw value
 *   and parses it back to the original object. On decompression or parse
 *   failure, reports a non-fatal error and returns `undefined`.
 *   Uncompressed data (no meta or `cmp !== 1`) passes through unchanged.
 */
export function compress<T = unknown>(options: CompressOptions): AtomPlugin<T> {
  return {
    name: 'compress',

    async beforeWrite(value: T, ctx: WriteCtx<T>): Promise<T | void> {
      const json = JSON.stringify(value);
      const compressed = await options.compress(json);
      ctx.meta.set({ cmp: 1 });
      return compressed as unknown as T;
    },

    async afterRead(raw: T | undefined, ctx: ReadCtx<T>): Promise<T | undefined> {
      const meta = ctx.meta.get();
      if (!meta || meta.cmp !== 1) return raw;
      if (raw === undefined) return undefined;

      try {
        const decompressed = await options.decompress(raw as unknown as string);
        return JSON.parse(decompressed) as T;
      } catch (err) {
        ctx.reportError(err instanceof Error ? err : new Error(String(err)));
        return undefined;
      }
    },
  };
}

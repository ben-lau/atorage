import type { AtomPlugin, WriteCtx, ReadCtx } from '../types';

export interface EncryptOptions {
  /**
   * Encrypt a JSON string to an opaque wire format. May be async.
   * Called during `beforeWrite`.
   */
  encrypt: (data: string) => Promise<string> | string;
  /**
   * Decrypt an opaque wire format back to a JSON string. May be async.
   * Called during `afterRead`.
   */
  decrypt: (data: string) => Promise<string> | string;
}

/**
 * encrypt({ encrypt, decrypt }): AtomPlugin
 *
 * Encryption at-rest plugin (spec §6.2).
 *
 * - `beforeWrite`: serializes the value via `JSON.stringify`, encrypts it,
 *   sets `{ enc: 1 }` in its meta namespace, and returns the encrypted
 *   string as the new stored value.
 * - `afterRead`: checks `meta.enc === 1`. If so, decrypts the raw value
 *   and parses it back to the original object. On decryption or parse
 *   failure, reports a non-fatal error and returns `undefined`.
 *   Unencrypted data (no meta or `enc !== 1`) passes through unchanged.
 *
 * Uses the Web Crypto API or any user-supplied transform (a simple
 * reverse function for testing).
 */
export function encrypt<T = unknown>(options: EncryptOptions): AtomPlugin<T> {
  return {
    name: 'encrypt',

    async beforeWrite(value: T, ctx: WriteCtx<T>): Promise<T | void> {
      const json = JSON.stringify(value);
      const encrypted = await options.encrypt(json);
      ctx.meta.set({ enc: 1 });
      return encrypted as unknown as T;
    },

    async afterRead(raw: T | undefined, ctx: ReadCtx<T>): Promise<T | undefined> {
      const meta = ctx.meta.get();
      if (!meta || meta.enc !== 1) return raw;
      if (raw === undefined) return undefined;

      try {
        const decrypted = await options.decrypt(raw as unknown as string);
        return JSON.parse(decrypted) as T;
      } catch (err) {
        ctx.reportError(err instanceof Error ? err : new Error(String(err)));
        return undefined;
      }
    },
  };
}

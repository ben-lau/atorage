import type { AtomPlugin, WriteCtx, ReadCtx } from '../types';
import { ValidationError } from '../errors';

/**
 * validate(fn): AtomPlugin
 *
 * Validation plugin (spec §6.2).
 *
 * - `beforeWrite`: calls `fn(value)`. If it throws, the set is aborted (fatal).
 *   The error propagates to the caller.
 * - `afterRead`: calls `fn(raw)`. If it throws, reports a non-fatal error via
 *   `ctx.reportError()` and returns `undefined` (not-found) so the caller does
 *   not receive invalid data.
 *
 * No meta interaction. Zero side effects on valid data.
 */
export function validate<T = unknown>(fn: (value: T) => void | never): AtomPlugin<T> {
  return {
    name: 'validate',

    beforeWrite(value: T, ctx: WriteCtx<T>): void {
      try {
        fn(value);
      } catch (err) {
        if (err instanceof ValidationError) throw err;
        throw new ValidationError(`Validation failed for key "${ctx.key}"`, ctx.key, value);
      }
    },

    afterRead(raw: T | undefined, ctx: ReadCtx<T>): T | undefined {
      if (raw === undefined) return undefined;
      try {
        fn(raw);
      } catch (err) {
        ctx.reportError(
          err instanceof ValidationError
            ? err
            : new ValidationError(`Invalid data for key "${ctx.key}"`, ctx.key, raw),
        );
        return undefined;
      }
      return raw;
    },
  };
}

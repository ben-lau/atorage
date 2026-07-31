import type { AtomPlugin, WriteCtx, ReadCtx, DelCtx } from '../types';

export interface LoggerOptions {
  /**
   * Custom log sink. Default: console.log.
   */
  log?: (message: string) => void;
}

/**
 * logger(options?): AtomPlugin
 *
 * Debug observer — logs all hook invocations (spec §6.2).
 *
 * - `afterWrite`: logs the set operation with the key.
 * - `afterRead`: logs the get operation with the key.
 * - `afterDelete`: logs the del operation with the key.
 * - `onError`: logs any reported error with key and message.
 *
 * Priority 100 (runs last / outermost) so it sees the final state.
 * No meta interaction. Pure passive observer.
 */
export function logger<T = unknown>(options?: LoggerOptions): AtomPlugin<T> {
  const log = options?.log ?? console.log;

  return {
    name: 'logger',
    priority: 100,

    afterWrite(_value: T, ctx: WriteCtx<T>): void {
      log(`[atorage] set ${ctx.key}`);
    },

    afterRead(raw: T | undefined, ctx: ReadCtx<T>): T | undefined {
      log(`[atorage] get ${ctx.key}`);
      return raw;
    },

    afterDelete(ctx: DelCtx): void {
      log(`[atorage] del ${ctx.key}`);
    },

    onError(error: Error, ctx: { key: string; atomId: string }): void {
      log(`[atorage] error ${ctx.key}: ${error.message}`);
    },
  };
}

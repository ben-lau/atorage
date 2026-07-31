import type { AtomPlugin, WriteCtx, ReadCtx } from '../types';

export interface VersionedConfig {
  /** The current data schema version. */
  current: number;
  /**
   * Migration functions keyed by the source version number.
   * `migrate[1]` transforms v1 data to v2, `migrate[2]` transforms v2 → v3, etc.
   * Each function receives the data as stored and must return the migrated form.
   */
  migrate: Record<number, (data: unknown) => unknown>;
}

export interface VersionedOptions {
  /**
   * When true, after a successful migration the plugin schedules a
   * fire-and-forget `ctx.writeSelf(migratedValue)` so that the next read
   * loads the already-migrated data directly. Default: false (migration
   * is performed on every read; the stored data is never updated).
   */
  persistMigration?: boolean;
}

/**
 * versioned({ current, migrate }, options?): AtomPlugin
 *
 * Data-versioning plugin (spec §6.2).
 *
 * - `beforeWrite`: stamps `ver = config.current` in its meta namespace.
 * - `afterRead`: if the stored version is lower than `current`, applies the
 *   migration chain to transform the data and returns the migrated value.
 *   If `persistMigration` is true, schedules a fire-and-forget write-back.
 *   If the stored version is greater than `current` (downgrade), throws.
 */
export function versioned<T = unknown>(
  config: VersionedConfig,
  options?: VersionedOptions,
): AtomPlugin<T> {
  const persistMigration = options?.persistMigration ?? false;

  return {
    name: 'versioned',

    beforeWrite(_value: T, ctx: WriteCtx<T>): void {
      ctx.meta.set({ ver: config.current });
    },

    async afterRead(raw: T | undefined, ctx: ReadCtx<T>): Promise<T | undefined> {
      if (raw === undefined) return undefined;

      const meta = ctx.meta.get();
      const storedVer = typeof meta?.ver === 'number' ? meta.ver : 0;

      if (storedVer > config.current) {
        throw new Error(
          `Data version ${storedVer} is newer than current ${config.current} (key: "${ctx.key}"). Downgrade is not supported.`,
        );
      }

      if (storedVer < config.current) {
        let data: unknown = raw;
        for (let v = storedVer; v < config.current; v++) {
          const migrateFn = config.migrate[v];
          if (!migrateFn) {
            throw new Error(`Missing migration for version ${v} → ${v + 1} (key: "${ctx.key}")`);
          }
          data = migrateFn(data);
        }

        if (persistMigration) {
          // fire-and-forget: atom schedules the set after the current
          // get pipeline returns (spec §9.4). Do NOT await.
          void ctx.writeSelf(data as T);
        }

        return data as T | undefined;
      }

      return raw;
    },
  };
}

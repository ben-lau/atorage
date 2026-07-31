import type { Raw, NamespacedMeta } from '../types';

interface Unwrapped {
  value: unknown;
  meta: Record<string, Record<string, unknown>>;
}

export function wrap(value: unknown, meta: Record<string, Record<string, unknown>>): Raw {
  const v = value === undefined ? null : value;
  if (Object.keys(meta).length === 0) {
    return { $v: v };
  }
  return { $v: v, $m: meta };
}

export function unwrap(stored: unknown): Unwrapped {
  if (stored == null) {
    return { value: undefined, meta: {} };
  }
  if (typeof stored === 'object' && '$v' in stored) {
    const raw = stored as Raw;
    return { value: raw.$v, meta: raw.$m ?? {} };
  }
  // bare value (external/legacy write) — treat as raw value
  return { value: stored, meta: {} };
}

const DRIVER_KEY = '__driver';

export function createNamespacedMeta(
  pluginName: string,
  store: Record<string, Record<string, unknown>>,
): NamespacedMeta {
  return {
    get() {
      return store[pluginName];
    },
    set(meta: Record<string, unknown>) {
      store[pluginName] = meta;
    },
  };
}

export function readDriverMeta(raw: Raw): Record<string, unknown> | undefined {
  return raw.$m?.[DRIVER_KEY];
}

export function writeDriverMeta(raw: Raw, driverMeta: Record<string, unknown>): Raw {
  const $m = { ...raw.$m, [DRIVER_KEY]: driverMeta };
  return { $v: raw.$v, $m };
}

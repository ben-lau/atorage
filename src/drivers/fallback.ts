import type { ChangeSignal, Driver, Raw } from '../types';
import { readDriverMeta, writeDriverMeta } from '../core/wrap';

interface Subscriber {
  key: string;
  fn: (signal: ChangeSignal) => void;
}

// Per spec §7.3: dedupe identical (key, op, source) signals that arrive within
// a short window — the same physical write fanned out across multiple sub-drivers
// (e.g. composeDriver layers) must yield exactly one forwarded signal. Distinct
// writes arriving later are not deduped.
const DEDUPE_WINDOW_MS = 50;

/**
 * fallbackDriver — a stateful independent Driver (NOT an enhancer), per-atom
 * instantiated. Combines sub-drivers with a write-pointer + read-time
 * reconciliation model (spec §7.2):
 *
 * 1. Write pointer (`activeIndexByKey`): set/del write to the active driver.
 *    On write failure, advance to the next available driver; never switch back
 *    within this lifetime (a degraded write to a secondary isn't synced to a
 *    recovered primary — switching back would read stale).
 * 2. Read reconciliation: get traverses ALL sub-drivers and returns the value
 *    with the highest `$m.__driver.ver`. No version = v0 (oldest). Tie → array
 *    order (first wins). This is what makes cross-tab consistency hold without
 *    init-time version scans or stale-copy deletion.
 * 3. Version numbering: every set stamps an auto-incrementing per-key version
 *    into `$m.__driver` via writeDriverMeta/readDriverMeta.
 * 4. subscribe aggregation (spec §7.3/§7.5): self signals come from
 *    fallback's OWN set/del (re-emitted synchronously before set resolves —
 *    §7.1 contract); external signals from any sub-driver are forwarded, with
 *    same-(key,op,source) short-window dedupe.
 */
export function fallbackDriver(drivers: Driver[]): Driver {
  if (drivers.length === 0) {
    throw new Error('fallbackDriver requires at least one driver');
  }

  const subscribers = new Set<Subscriber>();
  // activeIndexByKey is the WRITE pointer — only set/del consult it. get/has do
  // NOT (they read across all sub-drivers via read reconciliation). Defaults to
  // 0 (first driver); moves forward on write failure; never moves back.
  const activeIndexByKey = new Map<string, number>();
  // per-key auto-incrementing version counter, written into $m.__driver.ver.
  const versionCounters = new Map<string, number>();
  // dedupe state: key -> { op, source, ts } of the last forwarded external signal.
  const lastForwarded = new Map<
    string,
    { op: ChangeSignal['op']; source: ChangeSignal['source']; ts: number }
  >();

  function getActiveIndex(key: string): number {
    return activeIndexByKey.get(key) ?? 0;
  }

  function setActiveIndex(key: string, idx: number): void {
    activeIndexByKey.set(key, idx);
  }

  // Read-time reconciliation: traverse all sub-drivers, read raw, pick the one
  // with the highest __driver.ver. No version = v0 (0). Tie (equal ver) keeps
  // the earlier array-order winner (strict > ). Failed/empty sub-drivers skipped.
  async function readReconcile(key: string): Promise<Raw | undefined> {
    let bestRaw: Raw | undefined = undefined;
    let bestVer = -1; // v0 (0) beats -1, so an unversioned value still wins over "nothing"
    for (let i = 0; i < drivers.length; i++) {
      const d = drivers[i]!;
      let raw: Raw | undefined;
      try {
        raw = await d.get(key);
      } catch {
        // read reconciliation tolerates per-driver failures — skip
        continue;
      }
      if (raw === undefined) continue;
      const driverMeta = readDriverMeta(raw);
      const ver = typeof driverMeta?.ver === 'number' ? driverMeta.ver : 0;
      if (ver > bestVer) {
        bestVer = ver;
        bestRaw = raw;
      }
    }
    return bestRaw;
  }

  // Write-path degradation: from startIndex onward, find a driver that responds
  // (probe with has — lighter than get). Pin activeIndex to it. Returns null if
  // none work.
  async function findWorkingDriver(key: string, startIndex: number): Promise<Driver | null> {
    for (let i = startIndex; i < drivers.length; i++) {
      try {
        await drivers[i]!.has(key);
        setActiveIndex(key, i);
        return drivers[i]!;
      } catch {
        // this driver failed — try next
      }
    }
    return null;
  }

  function emit(signal: ChangeSignal): void {
    for (const sub of subscribers) {
      if (sub.key === signal.key) {
        sub.fn(signal);
      }
    }
  }

  // Forward an external signal from a sub-driver to fallback's own subscribers,
  // applying the §7.3 short-window dedupe on identical (key, op, source).
  function forwardExternal(signal: ChangeSignal): void {
    if (signal.source !== 'external') return; // only external signals are forwarded
    const now = Date.now();
    const last = lastForwarded.get(signal.key);
    if (
      last !== undefined &&
      last.op === signal.op &&
      last.source === signal.source &&
      now - last.ts < DEDUPE_WINDOW_MS
    ) {
      // same physical write fanned out across multiple sub-drivers — dedupe
      return;
    }
    lastForwarded.set(signal.key, { op: signal.op, source: signal.source, ts: now });
    emit({ key: signal.key, op: signal.op, source: 'external' });
  }

  return {
    name: 'fallback',

    async available(): Promise<boolean> {
      for (const d of drivers) {
        if (d.available) {
          try {
            if (await d.available()) return true;
          } catch {
            // try next
          }
        } else {
          // no availability check → assume available
          return true;
        }
      }
      return false;
    },

    async get(key: string): Promise<Raw | undefined> {
      // read-time reconciliation — does NOT consult activeIndexByKey
      return readReconcile(key);
    },

    async set(key: string, raw: Raw): Promise<void> {
      // write path: write active driver, fail → degrade forward, never switch back
      const currentIdx = getActiveIndex(key);
      const active = drivers[currentIdx]!;

      // increment per-key version counter and stamp into the envelope
      const currentVer = versionCounters.get(key) ?? 0;
      const newVer = currentVer + 1;
      versionCounters.set(key, newVer);
      const rawWithVer = writeDriverMeta(raw, { ver: newVer });

      try {
        await active.set(key, rawWithVer);
      } catch {
        // active failed — find next working driver from currentIdx + 1
        const next = await findWorkingDriver(key, currentIdx + 1);
        if (!next) throw new Error(`All drivers failed to set key "${key}"`);
        await next.set(key, rawWithVer);
      }
      // §7.1: self signal re-emitted synchronously within the async body,
      // BEFORE the returned promise resolves. The atom's _selfWrites counter is
      // still incremented at this point. (Sub-driver self signals are NOT
      // forwarded — only fallback's own emit produces the self signal, avoiding
      // double-emit.)
      emit({ key, op: 'set', source: 'self' });
    },

    async del(key: string): Promise<void> {
      const currentIdx = getActiveIndex(key);
      const active = drivers[currentIdx]!;
      try {
        await active.del(key);
      } catch {
        const next = await findWorkingDriver(key, currentIdx + 1);
        if (!next) throw new Error(`All drivers failed to del key "${key}"`);
        await next.del(key);
      }
      emit({ key, op: 'del', source: 'self' });
    },

    async has(key: string): Promise<boolean> {
      // read-time reconciliation — true if ANY sub-driver has the key (consistent
      // with get, avoiding has-says-yes/get-says-no contradictions)
      for (const d of drivers) {
        try {
          if (await d.has(key)) return true;
        } catch {
          // this driver failed — try next
        }
      }
      return false;
    },

    async keys(prefix?: string): Promise<string[]> {
      // keys is global — use the first sub-driver (array order), matching the
      // brief. Other sub-drivers' keys are reachable via get reconciliation.
      const first = drivers[0]!;
      return (await first.keys?.(prefix)) ?? [];
    },

    dispose(): void {
      subscribers.clear();
      lastForwarded.clear();
      for (const d of drivers) {
        d.dispose?.();
      }
    },

    subscribe(key: string, fn: (signal: ChangeSignal) => void): () => void {
      const sub: Subscriber = { key, fn };
      subscribers.add(sub);

      // Subscribe to this key on every sub-driver. fallback forwards external
      // signals (deduped); sub-driver self signals are NOT forwarded (fallback
      // emits its own self once in set/del).
      const subUnsubs: Array<() => void> = [];
      for (const d of drivers) {
        if (d.subscribe) {
          subUnsubs.push(d.subscribe(key, (signal) => forwardExternal(signal)));
        }
      }

      return () => {
        subscribers.delete(sub);
        for (const unsub of subUnsubs) unsub();
      };
    },
  };
}

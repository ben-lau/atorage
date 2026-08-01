# Atorage

[![CI](https://github.com/ben-lau/atorage/actions/workflows/ci.yml/badge.svg)](https://github.com/ben-lau/atorage/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/atorage)](https://www.npmjs.com/package/atorage)
[![npm downloads](https://img.shields.io/npm/dm/atorage)](https://www.npmjs.com/package/atorage)
[![codecov](https://codecov.io/gh/ben-lau/atorage/graph/badge.svg)](https://codecov.io/gh/ben-lau/atorage)
[![license](https://img.shields.io/npm/l/atorage)](https://github.com/ben-lau/atorage/blob/main/LICENSE)
[![bundle size](https://img.shields.io/bundlephobia/minzip/atorage)](https://bundlephobia.com/package/atorage)

Type-safe, composable storage layer for `localStorage`, `sessionStorage`, and `IndexedDB`.

[中文文档](./README.zh-CN.md)

## Features

- **Atomic** -- Each storage key is an independent `Atom` with its own driver, plugins, and lifecycle
- **Unified async API** -- `get()` / `set()` / `del()` / `has()` all return Promises
- **Driver abstraction** -- Swap localStorage, sessionStorage, IndexedDB, or custom backends
- **Fallback degradation** -- `fallbackDriver([primary, secondary])` with version-based read reconciliation and automatic write fallback; never switches back to a recovered primary
- **Hook-based plugin system** -- `beforeWrite`, `afterWrite`, `beforeRead`, `afterRead`, `beforeDelete`, `afterDelete`, `onError` hooks with priority ordering
- **Driver enhancers** -- `composeDriver(base, ...enhancers)` for signal-source (crossTab), transform (retry), and short-circuit (cache) layers
- **Scope management** -- Group atoms by scope for batch cleanup (like `AbortController` for storage)
- **Cross-instance sync** -- Atoms sharing the same driver+key see each other's writes via driver signals
- **Cross-tab sync** -- `crossTab` enhancer broadcasts writes via BroadcastChannel
- **Type-safe** -- Full TypeScript inference, strict mode, `verbatimModuleSyntax`
- **Framework-agnostic** -- Zero runtime dependencies, ESM + CJS dual format, tree-shakeable

## Install

```bash
pnpm add atorage
```

## Quick Start

```typescript
import { atom, withDriver } from 'atorage';
import { localStorageDriver } from 'atorage/drivers';

const token = atom<string>('auth-token', withDriver(localStorageDriver()));

await token.set('abc123');
console.log(await token.get()); // 'abc123'
console.log(await token.has()); // true
await token.del();
```

With plugins and scope:

```typescript
import { atom, createScope, withDriver, withScope, withPlugins } from 'atorage';
import { localStorageDriver } from 'atorage/drivers';
import { ttl, encrypt } from 'atorage/plugins';

const sessionScope = createScope('session');

const token = atom<string>(
  'token',
  withDriver(localStorageDriver()),
  withScope(sessionScope),
  withPlugins(
    ttl(30 * 60 * 1000), // 30 minute TTL
    encrypt({ encrypt: myEncrypt, decrypt: myDecrypt }),
  ),
);
// Storage key: "session:token"

await token.set('abc123');

// Logout: clear all session-scoped data
await sessionScope.clear();
```

## Table of Contents

- [Core Concepts](#core-concepts)
  - [Atom](#atom)
  - [Modifiers](#modifiers)
  - [defineAtom -- Preconfigured Factory](#defineatom----preconfigured-factory)
- [Drivers (Storage Backends)](#drivers-storage-backends)
  - [Built-in Drivers](#built-in-drivers)
  - [Fallback Driver -- Degradation Chains](#fallback-driver----degradation-chains)
  - [Compose Driver -- Enhancer Layers](#compose-driver----enhancer-layers)
  - [Custom Drivers](#custom-drivers)
- [Plugins](#plugins)
  - [ttl -- Time-to-Live](#ttl----time-to-live)
  - [validate -- Runtime Validation](#validate----runtime-validation)
  - [versioned -- Version Migration](#versioned----version-migration)
  - [debounce -- Write Debouncing](#debounce----write-debouncing)
  - [compress -- Compression](#compress----compression)
  - [encrypt -- Encryption](#encrypt----encryption)
  - [logger -- Logging](#logger----logging)
  - [Plugin Priority & Ordering](#plugin-priority--ordering)
  - [Custom Plugins](#custom-plugins)
- [Driver Enhancers](#driver-enhancers)
  - [crossTab -- Cross-Tab Sync](#crosstab----cross-tab-sync)
  - [retry -- Automatic Retry](#retry----automatic-retry)
  - [cache -- Read Cache](#cache----read-cache)
- [Scopes](#scopes)
- [Signal System (Cross-Instance Sync)](#signal-system-cross-instance-sync)
- [Utilities](#utilities)
- [Debug Tools](#debug-tools)
- [Test Utilities](#test-utilities)
- [Event System](#event-system)
- [Lifecycle](#lifecycle)
- [Architecture](#architecture)
- [Design Decisions & Trade-offs](#design-decisions--trade-offs)
- [Non-Goals](#non-goals)

## Core Concepts

### Atom

An Atom is the core abstraction -- an independent storage unit bound to a unique key, configurable with drivers, plugins, and scopes.

```typescript
interface Atom<T> extends EventTarget {
  readonly key: string;

  get(): Promise<T | undefined>;
  set(value: T): Promise<void>;
  del(): Promise<void>;
  has(): Promise<boolean>;
  dispose(): void;
}
```

| Method       | Description                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `get()`      | Read from driver through the plugin pipeline. Returns `undefined` for missing keys                               |
| `set(value)` | Write to driver through the plugin pipeline. Dispatches `change` event on success                                |
| `del()`      | Delete value. Dispatches `delete` event on success                                                               |
| `has()`      | Raw driver existence check — bypasses the plugin pipeline. For logical existence (e.g., TTL expiry), use `get()` |
| `dispose()`  | Destroy the atom, clean up all subscriptions and resources. Subsequent operations throw `AtomDisposedError`      |

### Modifiers

Modifiers are pure functions that configure an atom's drivers, scope, and plugins:

```typescript
import { atom, withDriver, withScope, withPlugins } from 'atorage';

const a = atom<string>(
  'key',
  withDriver(driver), // Specify storage backend
  withScope(scope), // Key prefix + scope.clear() registration
  withPlugins(ttl(1000), logger()), // Plugin chain
);
```

### defineAtom -- Preconfigured Factory

Share configuration across a group of atoms:

```typescript
import { atom, defineAtom, withDriver, withPlugins } from 'atorage';
import { localStorageDriver } from 'atorage/drivers';
import { encrypt } from 'atorage/plugins';

const secureAtom = defineAtom(
  withDriver(localStorageDriver()),
  withPlugins(encrypt({ encrypt: myEncrypt, decrypt: myDecrypt })),
);

const token = secureAtom<string>('token');
const refresh = secureAtom<string>(
  'refresh',
  withPlugins(validate(schema), logger()), // Additional plugins merged
);
```

The preset modifiers run first; additional modifiers passed at call-site are merged. Plugins are sorted by priority (ascending), so low-priority plugins from the preset always run before high-priority plugs added later.

## Drivers (Storage Backends)

### Built-in Drivers

```typescript
import {
  memoryDriver,
  localStorageDriver,
  sessionStorageDriver,
  indexedDBDriver,
  fallbackDriver,
  composeDriver,
} from 'atorage/drivers';
```

| Driver                   | Storage        | Serialization    | Best For                     |
| ------------------------ | -------------- | ---------------- | ---------------------------- |
| `memoryDriver()`         | In-memory Map  | None             | Testing, SSR, ephemeral data |
| `localStorageDriver()`   | localStorage   | JSON             | Small persistent data        |
| `sessionStorageDriver()` | sessionStorage | JSON             | Tab-scoped session data      |
| `indexedDBDriver(opts?)` | IndexedDB      | Structured clone | Large data, Blob/File        |

`indexedDBDriver` options:

```typescript
interface IndexedDBDriverOptions {
  dbName?: string; // Default: 'atorage'
  storeName?: string; // Default: 'kv'
}
```

**Driver interface** -- all drivers store values in the `{ $v, $m }` envelope format. Values are serialized/deserialized internally:

- localStorage / sessionStorage: Auto `JSON.stringify` / `JSON.parse`
- IndexedDB: Native structured clone, can store `File`, `Blob`, `ArrayBuffer` directly
- memory: Stores references as-is

### Fallback Driver -- Degradation Chains

`fallbackDriver([primary, secondary, ...])` combines sub-drivers with version-based read reconciliation and automatic write fallback:

```typescript
import { atom, withDriver } from 'atorage';
import { fallbackDriver, localStorageDriver, memoryDriver } from 'atorage/drivers';

const fb = fallbackDriver([localStorageDriver(), memoryDriver()]);
const data = atom('user-prefs', withDriver(fb));
```

**Behavior:**

- **Write path**: Writes to the first driver. If it fails, advances to the next available driver and pins to it -- never switches back within this atom's lifetime. Each write stamps an auto-incrementing version number.
- **Read reconciliation**: On `get()`, traverses ALL sub-drivers and returns the value with the highest version number. This is what makes cross-tab consistency hold without stale-copy deletion.
- **Signals**: Self signals are emitted once (not duplicated across sub-drivers). External signals from sub-drivers are forwarded with short-window deduplication.

### Compose Driver -- Enhancer Layers

`composeDriver(base, ...enhancers)` wraps a driver with enhancer layers:

```typescript
import { composeDriver, memoryDriver } from 'atorage/drivers';
import { crossTab, retry, cache } from 'atorage/enhancers';

const driver = composeDriver(
  memoryDriver(),
  crossTab('my-channel'), // signal-source layer (innermost)
  retry({ maxRetries: 3 }), // transform layer (middle)
  cache({ ttl: 60000 }), // short-circuit layer (outermost)
);
```

Layers are sorted automatically: signal-source (innermost) -> transform -> short-circuit (outermost). Within the same layer, declaration order is preserved.

### Custom Drivers

Implement the `Driver` interface:

```typescript
import type { Driver, Raw } from 'atorage';

function myDriver(): Driver {
  const store = new Map<string, Raw>();
  const subscribers = new Set<...>();
  return {
    name: 'myDriver',
    async get(key) {
      return store.get(key);
    },
    async set(key, raw) {
      store.set(key, raw);
      // Must emit self signal SYNCHRONOUSLY within set body (before resolve)
      for (const sub of subscribers) {
        if (sub.key === key) sub.fn({ key, op: 'set', source: 'self' });
      }
    },
    async del(key) { /* similar */ },
    async has(key) { return store.has(key); },
    async keys(prefix) { /* ... */ },
    available() { return true; },
    dispose() { store.clear(); subscribers.clear(); },
    subscribe(key, fn) {
      const sub = { key, fn };
      subscribers.add(sub);
      return () => subscribers.delete(sub);
    },
  };
}
```

## Plugins

Plugins hook into the atom's get/set/del pipeline. Each plugin has a unique `name` (used for namespaced metadata) and an optional `priority` (default 0, lower runs first).

```typescript
import { withPlugins } from 'atorage';
import { ttl, validate, versioned, debounce, compress, encrypt, logger } from 'atorage/plugins';
```

### ttl -- Time-to-Live

```typescript
const session = atom(
  'session',
  withDriver(d),
  withPlugins(ttl(30 * 60 * 1000)), // 30 minutes
);
```

- **Write**: Records expiry timestamp in plugin metadata
- **Read**: Returns `undefined` when expired (lazy expiry)

### validate -- Runtime Validation

```typescript
import { validate, ValidationError } from 'atorage/plugins';

const age = atom<number>(
  'age',
  withDriver(d),
  withPlugins(validate((v) => typeof v === 'number' && v >= 0)),
);
```

- **Write**: Throws `ValidationError` on validation failure, preventing the write
- **Read**: Returns `undefined` on validation failure, notifies via `error` event

### versioned -- Version Migration

```typescript
const prefs = atom(
  'prefs',
  withDriver(d),
  withPlugins(
    versioned({
      current: 3,
      migrate: {
        0: (data) => ({ ...data, theme: 'light' }),
        1: (data) => ({ ...data, locale: 'en' }),
        2: (data) => ({ ...data, notifications: true }),
      },
    }),
  ),
);
```

- **Write**: Tags `meta.ver = current`
- **Read**: Detects old versions, runs migrate functions sequentially, then writes back via `ctx.writeSelf()`

### debounce -- Write Debouncing

```typescript
const draft = atom('draft', withDriver(d), withPlugins(debounce(500)));
```

- Multiple `set()` within the delay window coalesce into one driver write
- The debounced write bypasses the plugin pipeline to avoid re-entrancy
- The `change` event fires after the debounced write lands

### compress -- Compression

```typescript
const large = atom('large', withDriver(d), withPlugins(compress({ compress: fn, decompress: fn })));
```

### encrypt -- Encryption

```typescript
const secret = atom('secret', withDriver(d), withPlugins(encrypt({ encrypt: fn, decrypt: fn })));
```

### logger -- Logging

```typescript
const item = atom('item', withDriver(d), withPlugins(logger()));
// [atorage] set item (0.12ms)

// Custom log function
const item2 = atom(
  'item2',
  withDriver(d),
  withPlugins(logger({ log: (msg) => myLogger.info(msg) })),
);
```

### Plugin Priority & Ordering

Plugins are sorted by `priority` ascending (default 0). Lower priority runs first. Equal priority preserves declaration order.

Recommended ordering:

```
validate (p=0) -> ttl (p=10) -> versioned (p=20) ->
compress (p=30) -> encrypt (p=40) -> logger (p=50)
```

For hooks:

| Hook           | Direction                               |
| -------------- | --------------------------------------- |
| `beforeWrite`  | value transforms (lower priority first) |
| `afterWrite`   | observers (lower priority first)        |
| `beforeRead`   | may short-circuit                       |
| `afterRead`    | value transforms (lower priority first) |
| `beforeDelete` | may block                               |
| `afterDelete`  | observers                               |
| `onError`      | error observers                         |

### Custom Plugins

Implement the `AtomPlugin` interface:

```typescript
import type { AtomPlugin, WriteCtx, ReadCtx, DelCtx } from 'atorage';

const myPlugin: AtomPlugin<string> = {
  name: 'myPlugin',
  priority: 0,
  beforeWrite(value, ctx) {
    // transform or validate value; return modified value
    console.log(`writing ${value} to ${ctx.key}`);
    return value.toUpperCase();
  },
  afterWrite(value, ctx) {
    // observe after successful write
    console.log(`wrote ${value}`);
  },
  beforeRead(ctx) {
    // return non-undefined to short-circuit (skip driver)
  },
  afterRead(raw, ctx) {
    // transform or observe the raw value from driver
    return raw;
  },
  beforeDelete(ctx) {
    // throw to block delete
  },
  afterDelete(ctx) {
    // observe after successful delete
  },
  onError(error, ctx) {
    // observe non-fatal errors
  },
};
```

**Side-effect methods** (on `ctx`): `deleteSelf()`, `writeSelf(value)`, `deferWrite(ms)` are fire-and-forget -- plugins must NOT await them. They schedule an operation after the current pipeline returns. `deferWrite(ms)` (available in `WriteCtx`) schedules a delayed write that bypasses the plugin pipeline when it fires.

## Driver Enhancers

Enhancers wrap a driver with additional behavior. Use `composeDriver()` to compose them.

```typescript
import { crossTab, retry, cache } from 'atorage/enhancers';
```

### crossTab -- Cross-Tab Sync

```typescript
const driver = composeDriver(localStorageDriver(), crossTab('my-channel'));
const a = atom('k', withDriver(driver));
```

- Broadcasts key + operation type (never the value) via BroadcastChannel on set/del
- Peer atoms receive an `external` signal and re-read from driver

### retry -- Automatic Retry

```typescript
const driver = composeDriver(memoryDriver(), retry({ maxRetries: 3, delay: 100 }));
```

- Retries failed driver operations with configurable delay
- Layer: transform

### cache -- Read Cache

```typescript
const driver = composeDriver(localStorageDriver(), cache({ ttl: 60000 }));
```

- Caches reads for the specified TTL, reducing driver I/O
- Cache is invalidated on set/del
- Layer: short-circuit

## Scopes

A Scope provides key prefixing and batch cleanup:

```typescript
import { createScope, withScope, atom, withDriver } from 'atorage';

const userScope = createScope('user:123');

const prefs = atom('prefs', withDriver(d), withScope(userScope));
// Actual storage key: "user:123:prefs"

const history = atom('history', withDriver(d), withScope(userScope));

// Logout: clear all user data at once
const { errors } = await userScope.clear();
if (errors.length > 0) {
  console.warn('Partial clear failure:', errors);
}
```

Nested scopes:

```typescript
const appScope = createScope('app');
const sessionScope = createScope('session', appScope);

const token = atom('token', withDriver(d), withScope(sessionScope));
// Actual storage key: "app:session:token"
```

`scope.dispose({ destroyAtoms: true })` runs the cleaner for every registered atom (clearing stored data) then drops the registry. Without `destroyAtoms`, atoms remain alive but the scope stops managing them.

## Signal System (Cross-Instance Sync)

Two atoms with the same key and same driver automatically see each other's writes:

```typescript
const d = memoryDriver();
const a = atom<string>('k', withDriver(d));
const b = atom<string>('k', withDriver(d));

await a.set('hello');
// b receives a 'change' event with { value: 'hello', source: 'self' }
// (emitted by the driver, forwarded by the atom)
```

This works because drivers emit `{ op: 'set'|'del', source: 'self' }` signals synchronously within `set()`/`del()` before the promise resolves. Atom instances subscribe to their driver's signals; the writing atom ignores its own self-signal (counter-based protection), while peer atoms receive and re-read from the driver.

## Utilities

```typescript
import { snapshot, restore, clearByPrefix } from 'atorage/utils';
```

### snapshot

```typescript
const data = await snapshot({ driver: d, prefix: 'myapp:' });
// Record<string, Raw> -- raw driver envelopes
```

### restore

```typescript
await restore(data, { driver: d });
// Restores raw envelopes to the driver
```

### clearByPrefix

```typescript
const count = await clearByPrefix('user:oldId:', { driver: d });
// Returns the number of deleted keys
```

## Debug Tools

```typescript
import { inspect, raw } from 'atorage/debug';
```

### inspect

```typescript
const info = await inspect(driver, 'my-key');
// → { exists: true, raw: { $v: 'hello', $m: { ... } }, value: 'hello', meta: { ... } }
```

### raw -- Direct Driver Access

```typescript
await raw.get(driver, 'key');
await raw.set(driver, 'key', value);
await raw.del(driver, 'key');
```

Bypasses the `{ $v, $m }` envelope for debugging and data migration.

## Test Utilities

```typescript
import { testDriver } from 'atorage/test';

testDriver('myDriver', () => createMyDriver());
```

Runs the standard driver conformance suite against a custom driver. Covers: get/set/del/has/keys/dispose/available and the synchronous self-signal contract (signals must fire within set/del before the promise resolves).

## Event System

Atom extends `EventTarget`:

```typescript
const token = atom<string>('token', withDriver(d));

token.addEventListener('change', (e) => {
  const { value, source } = (e as CustomEvent).detail;
  // source: 'self' (my own write) or 'external' (peer/driver)
  console.log('Value:', value);
});

token.addEventListener('delete', (e) => {
  const { source } = (e as CustomEvent).detail;
});

token.addEventListener('error', (e) => {
  const { error } = (e as CustomEvent).detail;
  console.error('Non-fatal error:', error);
});
```

| Event    | Trigger                                                         | detail                                                    |
| -------- | --------------------------------------------------------------- | --------------------------------------------------------- |
| `change` | Local `set`, or peer write via driver signal                    | `{ value: T \| undefined, source: 'self' \| 'external' }` |
| `delete` | Local `del`, or peer delete via driver signal, or scope `clear` | `{ source: 'self' \| 'external' }`                        |
| `error`  | Plugin or driver reported a non-fatal error                     | `{ error: Error }`                                        |

## Lifecycle

```typescript
const token = atom<string>('token', withDriver(d));
await token.set('abc');
token.dispose();
await token.get(); // throws AtomDisposedError
```

- After `dispose()`: `get()` / `set()` / `del()` / `has()` throw `AtomDisposedError`
- Unsubscribes from driver signals and scope cleanup
- Does NOT dispose the driver -- drivers may be shared across atoms

## Architecture

```
+-------------------------------------------------+
|  Atom API                                       |  atom(), defineAtom()
+-------------------------------------------------+
|  Plugin Pipeline (hooks)                        |  validate, ttl, encrypt, ...
+-------------------------------------------------+
|  Scope Management                               |  createScope(), key prefixing
+-------------------------------------------------+
|  Signal System (subscribe/emit)                 |  cross-instance sync
+-------------------------------------------------+
|  Driver (Persistence)                           |  localStorage, indexedDB, memory
+-------------------------------------------------+
```

### Storage Format

Value and metadata are merged into a single envelope, stored with one I/O operation:

```
{ $v: actualValue, $m: { ttl: { exp: 1749600000 }, __driver: { ver: 5 }, ... } }
```

- `$v` -- actual value
- `$m` -- metadata per plugin namespace (omitted when empty). `__driver` is reserved for driver-level metadata.
- The atom's core auto wraps/unwraps; plugins and user API see clean separated views.

### Plugin Metadata Namespacing

Each plugin writes metadata under its own name in `$m`. Two same-name plugins on one atom is forbidden (throws at construction) because their namespaces would collide. This isolates plugins from each other and lets `versioned` and `ttl` coexist without stepping on each other's metadata.

## Export Structure

| Import Path         | Contents                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `atorage`           | Core API: `atom`, `defineAtom`, `createScope`, modifiers, types, `AtomDisposedError`, `StorageError`, `ValidationError`              |
| `atorage/drivers`   | `memoryDriver`, `localStorageDriver`, `sessionStorageDriver`, `indexedDBDriver`, `fallbackDriver`, `composeDriver`, `DriverEnhancer` |
| `atorage/enhancers` | `crossTab`, `retry`, `cache`, `DriverEnhancer`                                                                                       |
| `atorage/plugins`   | `ttl`, `validate`, `versioned`, `debounce`, `compress`, `encrypt`, `logger`, `ValidationError`                                       |
| `atorage/utils`     | `snapshot`, `restore`, `clearByPrefix`                                                                                               |
| `atorage/debug`     | `raw`, `inspect` -- debug tools                                                                                                      |
| `atorage/test`      | `testDriver` -- driver conformance testing                                                                                           |

## Design Decisions & Trade-offs

### Unified Async API

All operations return Promises for API consistency. Switching drivers never requires call-site changes.

### No Transparent Get Cache

Every `get()` reads from the driver through plugins. There is no in-memory cache on the atom. For read caching at the driver layer, use the `cache` enhancer.

### Merged Value + Metadata Storage

The `{ $v, $m }` envelope guarantees atomic consistency between value and metadata in a single I/O operation.

### Lazy TTL Expiry

Expired data is not actively deleted; it's masked on read. This follows industry practice (Redis, Guava), reducing I/O overhead.

### Fallback Never Switches Back

After a write degrades from primary to secondary, the write pointer stays pinned. Switching back would mean writes go to a recovered primary while reads reconcile against stale data on the secondary -- contradictory and dangerous.

### Signal-Based Cross-Instance Sync

Atoms automatically sync via driver signals when they share the same driver instance. No explicit middleware needed. Self signals must fire synchronously within the driver's `set()`/`del()` body before the promise resolves -- this is a locked contract tested by `testDriver`.

### Zero Runtime Dependencies

All functionality including the IndexedDB driver is self-implemented. Core logic is lightweight.

### `has()` Bypasses the Plugin Pipeline

`has()` performs a raw driver-level existence check and does NOT traverse the plugin pipeline. This means TTL-expired keys still return `true` from `has()` (the data exists physically). For logical existence checks (e.g., accounting for TTL expiry), use `get()` which properly runs through the afterRead hook.

## Non-Goals

- **State management** -- no computed/derived atoms; that's the job of Jotai / Zustand
- **Framework bindings** -- no built-in React / Vue hooks; integrate via `EventTarget`
- **Quota management / LRU** -- atoms are independent; cross-atom eviction decisions don't fit the atomic model
- **External change detection** -- does not watch DevTools or third-party storage writes
- **Transactional batch** -- no cross-atom atomicity

## License

MIT

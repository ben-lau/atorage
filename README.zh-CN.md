# Atorage

[![CI](https://github.com/ben-lau/atorage/actions/workflows/ci.yml/badge.svg)](https://github.com/ben-lau/atorage/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/atorage)](https://www.npmjs.com/package/atorage)
[![npm downloads](https://img.shields.io/npm/dm/atorage)](https://www.npmjs.com/package/atorage)
[![codecov](https://codecov.io/gh/ben-lau/atorage/graph/badge.svg)](https://codecov.io/gh/ben-lau/atorage)
[![license](https://img.shields.io/npm/l/atorage)](https://github.com/ben-lau/atorage/blob/main/LICENSE)
[![bundle size](https://img.shields.io/bundlephobia/minzip/atorage)](https://bundlephobia.com/package/atorage)

原子化存储管理库。为 `localStorage`、`sessionStorage`、`IndexedDB` 提供统一的、可组合的、类型安全的管理方案。

[English](./README.md)

## 特性

- **原子化** -- 每个存储键是独立的 `Atom`，拥有自己的 driver、插件和生命周期
- **统一异步 API** -- `get()` / `set()` / `del()` / `has()` 均返回 Promise
- **Driver 抽象** -- 自由切换 localStorage、sessionStorage、IndexedDB 或自定义后端
- **降级链** -- `fallbackDriver([primary, secondary])` 基于版本号做读时协调，写时自动降级到可用 driver，且永不切回已恢复的主 driver
- **钩子式插件系统** -- `beforeWrite`、`afterWrite`、`beforeRead`、`afterRead`、`beforeDelete`、`afterDelete`、`onError` 钩子，按优先级排序
- **Driver 增强器** -- `composeDriver(base, ...enhancers)` 提供信号源（crossTab）、转换（retry）、短路（cache）三层
- **作用域管理** -- Scope 将 atom 分组，一键 clean / dispose
- **跨实例同步** -- 同 driver + 同 key 的 atom 通过 driver 信号自动感知对方写入
- **跨 tab 同步** -- `crossTab` 增强器通过 BroadcastChannel 广播写入
- **类型安全** -- 完整的 TypeScript 类型推导，`verbatimModuleSyntax: true`
- **框架无关** -- 零运行时依赖，ESM + CJS 双格式

## 安装

```bash
pnpm add atorage
```

## 快速开始

```typescript
import { atom, withDriver } from 'atorage';
import { localStorageDriver } from 'atorage/drivers';

const token = atom<string>('auth-token', withDriver(localStorageDriver()));

await token.set('abc123');
console.log(await token.get()); // 'abc123'
console.log(await token.has()); // true
await token.del();
```

带插件和作用域：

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
    ttl(30 * 60 * 1000), // 30 分钟过期
    encrypt({ encrypt: myEncrypt, decrypt: myDecrypt }),
  ),
);
// 实际存储 key: "session:token"

await token.set('abc123');

// 登出：清理作用域内所有数据
await sessionScope.clear();
```

## 目录

- [核心概念](#核心概念)
  - [Atom](#atom)
  - [修饰器](#修饰器)
  - [defineAtom -- 预配置工厂](#defineatom----预配置工厂)
- [Drivers（存储后端）](#drivers存储后端)
  - [内置 Driver](#内置-driver)
  - [fallbackDriver -- 降级链](#fallbackdriver----降级链)
  - [composeDriver -- 增强器组合](#composedriver----增强器组合)
  - [自定义 Driver](#自定义-driver)
- [插件](#插件)
  - [ttl -- 过期时间](#ttl----过期时间)
  - [validate -- 运行时校验](#validate----运行时校验)
  - [versioned -- 版本迁移](#versioned----版本迁移)
  - [debounce -- 写防抖](#debounce----写防抖)
  - [compress -- 压缩](#compress----压缩)
  - [encrypt -- 加密](#encrypt----加密)
  - [logger -- 日志](#logger----日志)
  - [插件优先级与排序](#插件优先级与排序)
  - [自定义插件](#自定义插件)
- [Driver 增强器](#driver-增强器)
  - [crossTab -- 跨 tab 同步](#crosstab----跨-tab-同步)
  - [retry -- 自动重试](#retry----自动重试)
  - [cache -- 读缓存](#cache----读缓存)
- [作用域](#作用域)
- [信号系统（跨实例同步）](#信号系统跨实例同步)
- [工具函数](#工具函数)
- [调试工具](#调试工具)
- [测试工具](#测试工具)
- [事件系统](#事件系统)
- [生命周期](#生命周期)
- [架构](#架构)
- [设计决策与权衡](#设计决策与权衡)
- [不做什么](#不做什么)

## 核心概念

### Atom

Atom 是核心抽象 -- 一个独立的存储单元，绑定到唯一 key，可配置 driver、插件和作用域。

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

| 方法         | 描述                                                                       |
| ------------ | -------------------------------------------------------------------------- |
| `get()`      | 通过插件管线从 driver 读取                                                 |
| `set(value)` | 通过插件管线写入 driver，成功后派发 `change` 事件                          |
| `del()`      | 删除值，派发 `delete` 事件                                                 |
| `has()`      | 原始 driver 层存在检查 — 绕过插件管线。逻辑存在（如 TTL 过期）请用 `get()` |
| `dispose()`  | 销毁 atom，清理所有订阅。后续操作抛出 `AtomDisposedError`                  |

### 修饰器

修饰器是纯函数，为 atom 配置 driver、作用域和插件：

```typescript
import { atom, withDriver, withScope, withPlugins } from 'atorage';

const a = atom<string>(
  'key',
  withDriver(driver), // 指定存储后端
  withScope(scope), // key 前缀 + scope.clear() 注册
  withPlugins(ttl(1000), logger()), // 插件链
);
```

### defineAtom -- 预配置工厂

为多个 atom 共享配置：

```typescript
import { defineAtom, withDriver, withPlugins } from 'atorage';
import { localStorageDriver } from 'atorage/drivers';
import { encrypt } from 'atorage/plugins';

const secureAtom = defineAtom(
  withDriver(localStorageDriver()),
  withPlugins(encrypt({ encrypt: myEncrypt, decrypt: myDecrypt })),
);

const token = secureAtom<string>('token');
```

预制修饰器先执行，调用时传入的额外修饰器合并。

## Drivers（存储后端）

### 内置 Driver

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

| Driver                   | 存储           | 序列化     | 适用场景       |
| ------------------------ | -------------- | ---------- | -------------- |
| `memoryDriver()`         | 内存 Map       | 无         | 测试、SSR      |
| `localStorageDriver()`   | localStorage   | JSON       | 小型持久化数据 |
| `sessionStorageDriver()` | sessionStorage | JSON       | tab 级会话数据 |
| `indexedDBDriver(opts?)` | IndexedDB      | 结构化克隆 | 大型数据/Blob  |

### fallbackDriver -- 降级链

```typescript
const fb = fallbackDriver([localStorageDriver(), memoryDriver()]);
const data = atom('user-prefs', withDriver(fb));
```

- **写路径**：写入第一个可用 driver。失败则前进到下一个并固定 -- 永不切回
- **读协调**：遍历所有子 driver，取版本号最高的值
- **信号**：self 信号只发一次；子 driver 的 external 信号去重转发

### composeDriver -- 增强器组合

```typescript
const driver = composeDriver(
  memoryDriver(),
  crossTab('my-channel'), // 信号源层（最内层）
  retry({ maxRetries: 3 }), // 转换层
  cache({ ttl: 60000 }), // 短路层（最外层）
);
```

层自动排序：信号源 -> 转换 -> 短路。同层内保持声明顺序。

### 自定义 Driver

实现 `Driver` 接口：

```typescript
import type { Driver, Raw } from 'atorage';

function myDriver(): Driver {
  const store = new Map<string, Raw>();
  const subscribers = new Set<...>();
  return {
    name: 'myDriver',
    async get(key) { return store.get(key); },
    async set(key, raw) {
      store.set(key, raw);
      // 必须在 set 函数体中同步派发 self 信号（在 promise resolve 之前）
      for (const sub of subscribers) {
        if (sub.key === key) sub.fn({ key, op: 'set', source: 'self' });
      }
    },
    async del(key) { /* 类似 */ },
    async has(key) { return store.has(key); },
    async keys(prefix) { /* ... */ },
    available() { return true; },
    dispose() { store.clear(); subscribers.clear(); },
    subscribe(key, fn) { /* ... */ },
  };
}
```

## 插件

插件通过钩子参与 atom 的 get/set/del 管线。每个插件都有唯一 `name`（用于元数据命名空间）和可选 `priority`（默认 0，越小越先执行）。

```typescript
import { withPlugins } from 'atorage';
import { ttl, validate, versioned, debounce, compress, encrypt, logger } from 'atorage/plugins';
```

### ttl -- 过期时间

```typescript
const session = atom('session', withDriver(d), withPlugins(ttl(30 * 60 * 1000)));
```

- **写**：记录过期时间戳到插件元数据
- **读**：过期返回 `undefined`（惰性过期）

### validate -- 运行时校验

```typescript
const age = atom<number>(
  'age',
  withDriver(d),
  withPlugins(validate((v) => typeof v === 'number' && v >= 0)),
);
```

- **写**：校验失败抛出 `ValidationError`，阻止写入
- **读**：校验失败返回 `undefined`，通过 `error` 事件通知

### versioned -- 版本迁移

```typescript
const prefs = atom(
  'prefs',
  withDriver(d),
  withPlugins(
    versioned({
      current: 3,
      migrate: { 0: (data) => ({ ...data, theme: 'light' }) },
    }),
  ),
);
```

### debounce -- 写防抖

```typescript
const draft = atom('draft', withDriver(d), withPlugins(debounce(500)));
```

多次 `set()` 在延迟窗口内合并为一次 driver 写入。防抖写入绕过插件管线以避免重入。

### compress -- 压缩

```typescript
const large = atom('large', withDriver(d), withPlugins(compress({ compress: fn, decompress: fn })));
```

### encrypt -- 加密

```typescript
const secret = atom('secret', withDriver(d), withPlugins(encrypt({ encrypt: fn, decrypt: fn })));
```

### logger -- 日志

```typescript
const item = atom('item', withDriver(d), withPlugins(logger()));
// [atorage] set item (0.12ms)
```

### 插件优先级与排序

推荐顺序（priority 从小到大）：

```
validate(p=0) -> ttl(p=10) -> versioned(p=20) -> compress(p=30) -> encrypt(p=40) -> logger(p=50)
```

### 自定义插件

实现 `AtomPlugin` 接口。`ctx` 上的 `deleteSelf()`、`writeSelf(value)`、`deferWrite(ms)` 是 fire-and-forget 方法，插件不得 await 它们。

## Driver 增强器

增强器为 driver 附加行为。通过 `composeDriver()` 组合。

```typescript
import { crossTab, retry, cache } from 'atorage/enhancers';
```

### crossTab -- 跨 tab 同步

广播 key + 操作类型（不传值）到其他 tab。对端 atom 收到 external 信号后从 driver 重新读取。

### retry -- 自动重试

```typescript
composeDriver(driver, retry({ maxRetries: 3, delay: 100 }));
```

### cache -- 读缓存

```typescript
composeDriver(driver, cache({ ttl: 60000 }));
```

## 作用域

```typescript
import { createScope, withScope } from 'atorage';

const userScope = createScope('user:123');
const prefs = atom('prefs', withDriver(d), withScope(userScope));
// 实际存储 key: "user:123:prefs"

await userScope.clear(); // 清理作用域下所有数据

// 嵌套作用域
const sessionScope = createScope('session', userScope);
// key: "user:123:session:token"
```

## 信号系统（跨实例同步）

同 driver + 同 key 的 atom 自动通过 driver 信号同步：

```typescript
const d = memoryDriver();
const a = atom<string>('k', withDriver(d));
const b = atom<string>('k', withDriver(d));

await a.set('hello');
// b 收到 'change' 事件，{ value: 'hello', source: 'self' }
// （由 driver 发出，atom 转发）
```

Driver 在 `set()`/`del()` 函数体内同步派发 `source:'self'` 信号（在 promise resolve 之前）。写入 atom 的计数器屏蔽自己的 self 信号（防止回音），同伴 atom 接收信号后从 driver 重新读取。

## 工具函数

```typescript
import { snapshot, restore, clearByPrefix } from 'atorage/utils';
```

### snapshot

```typescript
const data = await snapshot({ driver: d, prefix: 'myapp:' });
// Record<string, Raw> -- 原始 driver 信封
```

### restore

```typescript
await restore(data, { driver: d });
```

### clearByPrefix

```typescript
const count = await clearByPrefix('user:oldId:', { driver: d });
```

## 调试工具

```typescript
import { inspect, raw } from 'atorage/debug';
```

### inspect

```typescript
const info = await inspect(driver, 'my-key');
// { exists, raw: { $v, $m }, value, meta }
```

### raw -- 直接 Driver 访问

```typescript
await raw.get(driver, 'key');
await raw.set(driver, 'key', value);
```

## 测试工具

```typescript
import { testDriver } from 'atorage/test';

testDriver('myDriver', () => createMyDriver());
```

## 事件系统

Atom 继承 `EventTarget`，派发 `change`、`delete`、`error` 事件。`change` 和 `delete` 的 detail 包含 `source: 'self' | 'external'`。

## 生命周期

`dispose()` 后所有操作抛出 `AtomDisposedError`。不会释放 driver（driver 可跨 atom 共享）。

## 架构

```
+-------------------------------------------------+
|  Atom API                                       |
+-------------------------------------------------+
|  插件管线 (beforeWrite/afterRead/...)            |
+-------------------------------------------------+
|  作用域管理 (createScope, key 前缀)              |
+-------------------------------------------------+
|  信号系统 (subscribe/emit, 跨实例同步)           |
+-------------------------------------------------+
|  Driver (持久化)                                 |
+-------------------------------------------------+
```

### 存储格式

值 + 元数据合并为单一信封：

```
{ $v: actualValue, $m: { ttl: { exp: ... }, __driver: { ver: ... } } }
```

## 导出结构

| 导入路径            | 内容                                                                        |
| ------------------- | --------------------------------------------------------------------------- |
| `atorage`           | `atom`, `defineAtom`, `createScope`, 修饰器, 类型, 错误类                   |
| `atorage/drivers`   | 所有内置 driver + `fallbackDriver`, `composeDriver`                         |
| `atorage/enhancers` | `crossTab`, `retry`, `cache`                                                |
| `atorage/plugins`   | `ttl`, `validate`, `versioned`, `debounce`, `compress`, `encrypt`, `logger` |
| `atorage/utils`     | `snapshot`, `restore`, `clearByPrefix`                                      |
| `atorage/debug`     | `raw`, `inspect`                                                            |
| `atorage/test`      | `testDriver`                                                                |

## 设计决策与权衡

- **统一异步 API**：所有操作返回 Promise，切换 driver 无需改动调用方
- **无透明读缓存**：每次 `get()` 从 driver 读取。需要读缓存使用 `cache` 增强器
- **值+元数据合并存储**：`{ $v, $m }` 信封保证原子一致性
- **惰性 TTL 过期**：遵循 Redis/Guava 的行业惯例，减少 I/O 开销
- **降级不切回**：写指针固定后可避免恢复后读写不一致
- **信号式跨实例同步**：同 driver 实例的 atom 自动同步，无需额外中间件
- **零运行时依赖**：包括 IndexedDB driver 在内全部自实现

## 不做什么

- **状态管理** -- 无 computed/derived atom，交给 Jotai/Zustand
- **框架绑定** -- 无内置 React/Vue hooks，通过 `EventTarget` 集成
- **配额管理/LRU** -- atom 相互独立
- **外部变更检测** -- 不监听 DevTools 或第三方存储写入
- **事务性 batch** -- 无跨 atom 原子性

## License

MIT

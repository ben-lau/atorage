# Atorage 重构设计：从耦合中间件到分层钩子

**日期**：2026-07-28
**状态**：已对齐，待实现
**作者**：brainstorming session 沉淀

---

## 1. 背景与动机

Atorage v0.0.4 是一个原子化的存储管理库——每个 key 是一个独立的 Atom，自带 driver、中间件、scope、事件、生命周期。这与 unstorage/localforage 的"中心化存储门面"本质不同：差异不在读路径，而在**管理单元**（per-key vs 全存储）。

但 v0.0.4 在"为正确性而产生的耦合"上积累了多处不优雅：

- `refresh` / `writeback` / `isWriteback` 是协调（sync/tabSync）住在值管道里催生的补丁。
- 中间件顺序心智负担重，`meta` 是共享口袋（`exp/ver/enc/cmp` 撞 key）。
- `batch` 假装事务、`update` 假装原子性，但孤岛模型下都保证不了。
- `sync()`/`tabSync()` 用模块全局池，隐藏耦合。
- driver 数组降级逻辑复杂，暴露给 atom。
- `undefined` 语义过载（不存在 / 没读过 / 静默吞）。

本文档是一次推倒重做级的设计重构，目标：**好用、符合直觉、易维护、易增强迭代**。架构和 API 都可以重做，只要符合定位。

## 2. 定位（不可动的锚）

Atorage 是**原子化的存储管理工具**：

- 每个 key 是一个独立、可组合、可增强的 Atom——自带 driver、插件、scope、事件、生命周期。这是和 unstorage/localforage 的本质分界（它们的 watch 是全存储流，atorage 的 change 是 per-key）。
- 增强能力完全渐进式可组合（后端、插件、作用域命名等），且方便用户封装。
- 数据存储可靠安全。
- **不是** unstorage/localforage（中心化、对 driver 做统一 get/set），**不是**状态管理库（无响应式、无 computed/derived）。

## 3. 核心原则（所有设计的裁判标准）

1. **atom 是孤岛** —— 默认不共享、不协调、不原子。协调 opt-in，原子性不假装。
2. **driver 是真相** —— `get()` 永远 I/O 读正确值；同步取最近值不是 atom 核心职责（用户订阅 change 自己维护）。
3. **能力分层归位** —— fallback 进 driver 层、协调进 driver 信号、变换进 atom 钩子、批量进消费者。每层只做自己的事。
4. **不假装、不静默吞** —— 不提供保证不了的能力（update 跨实例原子、batch 事务），不静默吞用户输入（set(undefined) 报错）。

## 4. 已定决策总表

| #    | 痛点                               | 决策                                                               | 治愈逻辑                                                  |
| ---- | ---------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------- |
| Q1   | 真相在哪                           | driver 是真相，get 永远 I/O；peek 砍掉                             | 存储库定位，非内存状态库                                  |
| Q2   | refresh/writeback/isWriteback 耦合 | 协调外置出值管道                                                   | driver 是真相，peer 收信号自己 get 读对值；迁移在读时发生 |
| Q4a  | driver 数组复杂                    | `fallbackDriver` 独立 driver 吃掉降级                              | atom 只见单 driver 接口                                   |
| Q4b  | sync/tabSync 全局池                | driver `subscribe` 信号统一覆盖同 tab 跨实例 + 跨 tab              | 无 bus、无全局池、无 sync 中间件                          |
| Q4d  | 跨实例锁无解                       | 不提供，文档说明用外部锁                                           | 不假装保证原子性                                          |
| Q6   | 中间件顺序 + context 耦合          | 钩子模型（实体生命周期）+ priority 自动排序                        | 顺序被切片化消解，ctx 局部瘦                              |
| Q7   | update 反直觉                      | 删除                                                               | 孤岛下保证不了跨实例原子，留着是假装                      |
| Q8'  | batch 反直觉                       | 删除（连 silent 也删）                                             | 孤岛下批量非事务，所有 set 都发事件                       |
| Q9   | undefined 语义过载                 | get 返回 `T\|undefined`（undefined=不存在），set(undefined) 抛错   | 消除静默吞，单一语义                                      |
| §1   | 钩子从实体出发                     | 7 个生命周期钩子，全事件式，不为插件命名                           | 钩子来自 atom 实体，不来自插件用途                        |
| §1   | 缓存放哪                           | peek 砍掉；I/O 缓存做 driver 增强 `cache()`                        | 缓存单一归属 driver 层                                    |
| §2   | fallback 形态                      | 独立 driver + 版本号选最新 + 降级不切回                            | 状态机简单，生命周期切换靠版本号                          |
| §2   | 跨 tab 信号                        | driver 增强 `crossTab()`，opt-in                                   | 基础 driver 不保证跨 tab                                  |
| §2   | 增强器表达                         | `composeDriver(base, ...enhancers)` 扁平管道                       | 解决嵌套丑                                                |
| §3   | meta 耦合                          | 按插件名命名空间隔离，ctx 暴露访问器                               | 撞 key 消失，物理隔离                                     |
| §3   | driver 版本号                      | 保留 key `__driver`，和插件命名空间分开                            | 两层版本语义不混                                          |
| §4   | scope 定位                         | namespace + cleaner 注册管理器，不耦合 driver                      | scope 管 atom 不碰 driver                                 |
| §4   | 错误模型                           | 钩子抛错统一阻塞，非阻塞用 `ctx.reportError`                       | 两通道语义清晰                                            |
| §4   | 事件可靠性                         | set/del/external 必发，不丢不重，self 发起方忽略，载荷带 source    | peek 砍后 change 是唯一同步源                             |
| §5   | 修饰器                             | 保留 `withXxx` 修饰器风格                                          | 配置层也可组合                                            |
| §5   | 命名规则                           | `xxxDriver`=driver、`xxx()`=插件/增强器、`withXxx()`=修饰器        | 每类专属命名                                              |
| §5   | 两类插件                           | 保留值层 + driver 增强两种，导入路径区分；PluginPack/withPack 砍掉 | 无真实跨层能力，统一无收益反增复杂                        |
| 审阅 | composeDriver 顺序                 | 顺序敏感不自动排序，用户自负                                       | enhancer 顺序本质是嵌套层次，非同层可排序                 |
| 审阅 | fallbackDriver.subscribe           | self 信号跟 active driver，external 聚合全部子 driver，去重        | 降级切换后 self 源跟着切，external 始终全听               |
| 审阅 | beforeRead 短路                    | 默认不短路走 I/O；返回非 undefined 则短路（受控 escape hatch）     | Q1 从绝对保证放宽为默认保证+插件可覆盖                    |
| 审阅 | ttl 过期事件                       | 默认 lazy 不发事件；deleteOnExpire 选项主动清理+发 delete          | 过期是读时判定，发 delete 会误导订阅者                    |

## 5. 架构总览

```
atom (值层, 孤岛)
 ├─ 修饰器: withDriver / withScope / withPlugins / withPack
 ├─ 值层插件 (atorage/plugins): 订阅 atom 生命周期钩子
 │   管数据变换: encrypt/compress/validate/ttl/versioned/...
 │   钩子: beforeWrite/afterWrite/beforeRead/afterRead/beforeDelete/afterDelete/onError
 └─ driver (存储层, 可增强)
     ├─ composeDriver(base, ...enhancers): 扁平管道构造
     │   ├─ base: 独立 driver (memoryDriver/localStorageDriver/.../fallbackDriver)
     │   └─ enhancers (atorage/drivers/enhancers): crossTab/cache/retry/...
     └─ driver.subscribe(key, fn): 统一信号源 (self + external)
```

**两个正交增强轴**：

- 值层（插件，管数据语义）——订阅 atom 钩子，priority 排序。
- 存储层（driver 增强，管后端行为）——composeDriver 管道，嵌套包装。
- 界限标准：**这个能力换一个 driver 还成不成立？** 成立→driver 增强（fallback 换 driver 仍成立）；不成立→值层插件（encrypt 换 driver 还是 encrypt）。

## 6. §1 钩子集合 + 缓存归属

### 6.1 钩子来自实体生命周期，不为插件命名

atom 实体的客观生命周期点：

| 钩子           | 触发时机             | 载荷           | 能做什么                                                             |
| -------------- | -------------------- | -------------- | -------------------------------------------------------------------- |
| `beforeWrite`  | 收到值、落盘前       | `(value, ctx)` | 改值、校验抛错、调度延后                                             |
| `afterWrite`   | 落盘成功后           | `(value, ctx)` | 观察                                                                 |
| `beforeRead`   | 读 driver 前         | `(ctx)`        | 默认只观察；**受控短路**：返回非 undefined 值则跳过 driver+afterRead |
| `afterRead`    | 读 driver 后、返回前 | `(raw, ctx)`   | 改值、转换、迁移                                                     |
| `beforeDelete` | 删 driver 前         | `(ctx)`        | 观察/拦截                                                            |
| `afterDelete`  | 删 driver 后         | `(ctx)`        | 观察                                                                 |
| `onError`      | 任意钩子/driver 抛错 | `(err, ctx)`   | 观察/兜底                                                            |

**全事件式，不分两类。** 同钩子多插件按 `priority` 排序（默认 0）。

### 6.2 beforeRead 的受控短路

默认行为：`beforeRead` 只观察，不返回值 → get 走 I/O（Q1 作为默认保证成立）。

**受控 escape hatch**：`beforeRead` 返回非 undefined 值 → 跳过 driver 读 + 跳过 afterRead，直接返回该值。这是给非缓存高级场景（离线兜底、权限条件读等）的口子，插件作者自负（值可能 stale）。

**不等于缓存归 atom 层**——缓存仍归 driver 层 `cache()`（driver 自管失效最对）。beforeRead 短路不是缓存机制，是高级覆盖能力。Q1 从"绝对保证"放宽为"默认保证 + 插件可覆盖"。

### 6.2 插件如何在钩子上实现（不为插件打点命名）

- **compress/encrypt**：订阅 `beforeWrite`（变换）+ `afterRead`（还原），插件作者自己保证对称。
- **versioned**：订阅 `afterRead` 检查版本，迁移后要写回就显式调 `atom.set()`（自然发事件，无 writeback）。
- **ttl**：订阅 `beforeWrite`（存 exp 进 meta）+ `afterRead`（检查过期）。过期时 afterRead 返回 undefined（get 返回"不存在"），**默认不发事件**（driver 里数据还在，发 delete 会误导）。要主动清理+通知，用 `deleteOnExpire` 选项（调 del，发 delete）——默认 lazy。
- **validate**：订阅 `beforeWrite`，校验失败抛错。
- **debounce**：订阅 `beforeWrite`，拦截调度。
- **lock**：订阅 `beforeWrite`，加锁。

### 6.3 缓存归属

- **peek 砍掉**。atom 只有 get/set/del/has + 事件。
- **I/O 缓存**做 driver 增强 `cache()`（在 `atorage/drivers/enhancers`）。driver 自己管缓存失效（set 时清、external 信号时清）。atom 不感知。
- 用户要同步取最近值：订阅 change 事件自己维护（可做 computed 风格）。

## 7. §2 driver 信号 + fallback + 增强

### 7.1 Driver 接口（新增 subscribe）

```ts
interface Driver {
  get(key: string): Promise<Raw | undefined>;
  set(key: string, raw: Raw): Promise<void>;
  del(key: string): Promise<void>;
  has(key: string): Promise<boolean>;
  keys?(): Promise<string[]>;
  dispose?(): void;
  available?(): boolean | Promise<boolean>;
  subscribe?(key: string, fn: (signal: ChangeSignal) => void): () => void;
}

interface ChangeSignal {
  key: string;
  op: 'set' | 'del';
  source: 'self' | 'external'; // 本进程发起 vs 外部写入
}
```

**`source` 解决"自己 set 自己收到"**：

- `self`：本进程 atom 调 set/del 触发。发起方 atom 忽略（已在 set 路径发过 change）；其他同 key atom 收到（跨实例通知）。
- `external`：外部写入（别的 tab/进程）。所有订阅者收到（跨 tab 通知）。

### 7.2 fallbackDriver（独立 driver，非增强器）

```ts
function fallbackDriver(drivers: Driver[]): Driver;
```

**有状态独立 driver**，per-atom 实例化：

- 内部维护 `activeDriver` 指针。
- **降级后本次生命周期不切回**（dispose 或刷新才结束）。下次开页面重新初始化。
- **初始化时遍历所有子 driver 取同 key 的版本号**（envelope `$m.__driver.ver`），选版本号最新的为 active driver，其余舍弃。无版本号视为 v0（最旧）。
- 异步删 stale 副本（失败无妨，版本号兜底）。
- fallbackDriver 在 set 时往 envelope `$m.__driver` 写自增版本号，作为 driver 层契约。

**不切回的理由**：降级写副 driver 的值，主 driver 恢复后没同步——切回会读到旧值。本次生命周期固定在 active driver，一致性有保证。新页面靠版本号选最新解决跨生命周期一致性。

### 7.3 fallbackDriver.subscribe 的降级切换逻辑

fallbackDriver 实现 Driver 接口的 subscribe，按信号来源分别处理：

- **self 信号只来自 active driver**——本进程只写 active，set/del 触发的 self 信号源跟着 active 走。降级切换 active 后，下次 self 信号自动从新 active 发出。
- **external 信号聚合所有子 driver**——即使 active 是 idb，ls 的 storage event 也要听（别的 tab 可能写 ls）。fallbackDriver 同时订阅所有子 driver 的 external 信号，任一发出就转发给上层。
- **去重**：同一 (key, op, source) 短时间内去重，避免多个子 driver 同时发信号导致重复通知。

这样 atom 订阅 fallbackDriver.subscribe 即可，不感知降级链内部结构。

### 7.4 driver 增强（composeDriver + 增强）

```ts
function composeDriver(base: Driver, ...enhancers: ((d: Driver) => Driver)[]): Driver;
```

扁平管道，从左到右 = 从基础到外层包装：

```ts
const store = composeDriver(
  fallbackDriver([localStorageDriver(), sessionStorageDriver()]),
  retry(),
  cache(),
  crossTab('app-channel'),
);
// 等价于 crossTab(cache(retry(fallbackDriver(...))))
```

**顺序语义（顺序敏感，不自动排序）**：enhancer 的数组顺序即包装顺序，等价于函数嵌套。顺序敏感——`cache(retry(base))`（缓存命中不重试）≠ `retry(cache(base))`（重试后才缓存）。**用户自负顺序，系统不自动排序**（与值层插件的 priority 自动排序不同——driver 增强器的顺序本质是嵌套层次，不是同层可排序项）。

内置增强（`atorage/drivers/enhancers`）：

- `crossTab(channel)` —— 包装 driver，set/del 后向 BroadcastChannel 广播 `{key, op}`，监听 BC 转 external 信号。跨 tab 通知 opt-in。
- `cache()` —— 包装 driver，I/O 缓存，driver 自己管失效。
- `retry()` / `withQuotaGuard()` —— 未来扩展。

### 7.5 跨 tab 一致性的真实约束

- 基础 driver 不保证跨 tab。要跨 tab 一致，链里要么有天然 external 信号的 driver（localStorage 的 storage event），要么给无信号 driver（idb）挂 `crossTab`。
- 降级跨 tab 同步问题：tab1 降级写 ls，tab2 的 idb 活着。靠 ls 的 external 信号（storage event）通知 tab2，tab2 get 读 driver（fallback 会试 idb 再试 ls，从 ls 读到）。但 tab2 写 idb 时 tab1 收不到（idb 无 external 信号）——需要 tab2 也接 crossTab 增强。**文档讲清：跨 tab 一致需要相关 tab 都接同信道。**

## 8. §3 meta 命名空间 + envelope

### 8.1 envelope 形状（保留 + 命名空间化）

```ts
{
  $v: <value>,
  $m: {
    ttl: { exp: 1735660800 },        // 插件按名命名空间
    versioned: { ver: 2 },
    encrypt: { alg: 'AES-GCM' },
    __driver?: { ver: 42 }            // driver 层保留 key（fallback 版本号）
  }
}
```

### 8.2 ctx 暴露命名空间访问器

插件不直接碰 `$m`，通过 ctx 的访问器只读写自己的命名空间：

```ts
interface NamespacedMeta {
  get(): Record<string, unknown> | undefined;
  set(meta: Record<string, unknown>): void;
}
```

系统在调度钩子时，根据当前插件 name，给 ctx.meta 绑定到 `$m[pluginName]`。物理隔离。

### 8.3 容错性（保留现有 unwrap 容忍）

- 无 envelope → 当作 `$v = stored, $m = {}`。
- 有 envelope 但某插件命名空间不存在 → 该插件 get() 返回 undefined，正常。
- `__driver.ver` 不存在 → 视为 v0（最旧）。

### 8.4 同名插件注册报错

同 atom 不允许装两个同名插件，注册时报错。防撞命名空间。

## 9. §4 scope + 错误模型 + 事件可靠性

### 9.1 Scope

```ts
function createScope(name: string, parent?: Scope): Scope;

interface Scope {
  name: string;
  prefix: string; // 含父 scope 前缀
  _register(cleaner: () => Promise<void>): () => void; // atom 注册 () => atom.del()
  clear(): Promise<ClearResult>; // 调注册 cleaner（atom.del），不销毁 atom
  dispose(options?: { destroyAtoms?: boolean }): void; // 注销 cleaner，可选销毁 atom
}
```

- **scope 管 atom，不耦合 driver**。atom 自己知道自己的 driver（可能是 fallback 包装的），scope 只调 `() => atom.del()`，不绕过 atom 碰 driver。
- 持有的是 cleaner 函数（非 atom 引用、非 driver），耦合弱。
- 嵌套靠 parent。`clear`/`dispose` 不递归子 scope（避免意外销毁子 scope atom）。
- `clearByPrefix` 保留在 `atorage/utils`（driver 层 brute force 工具，用于 scope 够不着的残留数据），与 scope.clear 各管各的。

### 9.2 错误模型

**钩子抛错统一阻塞**（无论 before/after/onRead），throw 给调用者。开发者要非阻塞用 `ctx.reportError(err)`，发 error 事件，不阻塞。

- **致命错误 throw only**：driver 全部失败、validate 抛错、set(undefined) 抛错、atom disposed。throw 给调用者，**不发 error 事件**（throw 已是强信号，重复通知会让非调用者观察者误判）。
- **非致命错误 event only**：driver 降级（主失败副成功）、钩子 reportError 但操作继续。发 error 事件，不 throw。
- **throw 与 error 事件分离**：throw = 调用者处理；error 事件 = 观察者关注。

### 9.3 事件可靠性（peek 砍后 change 是唯一同步源）

- **何时发**：set 成功后必发 change；del 成功后必发 delete；external/self 信号触发必发。
- **不丢不重**：按 (key, op) 短时间去重；事件在操作完成后发；监听者抛错被 try/catch 吞，不影响操作。
- **顺序**：change 在 driver 写入成功后发，保证监听者收到时再 get 能读到新值。external 信号 → atom get 读 driver 拿新值 → 发 change。
- **self 信号过滤**：发起方 atom 忽略自己的 self 信号（已在 set 路径发过 change）；其他同 key atom 收到 self 信号发 change。
- **载荷**：

```ts
interface AtomChangeEventDetail<T> {
  value: T | undefined;
  source: 'self' | 'external';
}
```

## 10. §5 公共 API

### 10.1 命名规则

| 类别               | 命名规则            | 示例                                           |
| ------------------ | ------------------- | ---------------------------------------------- |
| Driver（独立实现） | `xxxDriver`         | `memoryDriver`, `fallbackDriver`               |
| Driver 增强        | `xxx`（纯名词工厂） | `crossTab(ch)`, `cache()`, `retry()`           |
| 值层插件           | `xxx`（纯名词工厂） | `ttl()`, `encrypt()`, `validate()`             |
| 修饰器             | `withXxx`           | `withDriver()`, `withScope()`, `withPlugins()` |
| driver 构造        | `composeDriver`     | `composeDriver(base, ...enhancers)`            |

### 10.2 完整 API 表面

```ts
// ── 核心 ──────────────────────────────────────────
function atom<T>(key: string, ...modifiers: AtomModifier<T>[]): Atom<T>
function defineAtom<T>(...preset: AtomModifier<T>[]): (key: string, ...more: AtomModifier<T>[]) => Atom<T>

interface Atom<T> extends EventTarget {
  readonly key: string
  get(): Promise<T | undefined>          // 永远 I/O，undefined=不存在
  set(value: T): Promise<void>           // set(undefined) 抛错，要删用 del
  del(): Promise<void>
  has(): Promise<boolean>
  dispose(): void
  // 无 peek、无 update、无 batch、无 getMeta
}

type AtomModifier<T> = (config: AtomConfig<T>) => AtomConfig<T>

// ── 修饰器 ────────────────────────────────────────
withDriver(driver: Driver)
withScope(scope: Scope)
withPlugins(...plugins: AtomPlugin[])

// ── 值层插件 ──────────────────────────────────────
interface AtomPlugin<T = any> {
  name: string
  priority?: number                       // 同钩子内排序，默认 0
  beforeWrite?(value: T, ctx: WriteCtx): T | void | Promise<T | void>
  afterWrite?(value: T, ctx: WriteCtx): void | Promise<void>
  beforeRead?(ctx: ReadCtx): T | undefined | void | Promise<T | undefined | void>   // 默认观察；返回非 undefined 则短路 driver+afterRead
  afterRead?(raw: T | undefined, ctx: ReadCtx): T | undefined | Promise<T | undefined>
  beforeDelete?(ctx: DelCtx): void | Promise<void>
  afterDelete?(ctx: DelCtx): void | Promise<void>
  onError?(err: unknown, ctx: any): void
}

interface WriteCtx { key: string; atomId: string; meta: NamespacedMeta; reportError(e: Error): void }
interface ReadCtx  { key: string; atomId: string; meta: NamespacedMeta; reportError(e: Error): void }
interface DelCtx   { key: string; atomId: string; reportError(e: Error): void }

interface NamespacedMeta {
  get(): Record<string, unknown> | undefined
  set(meta: Record<string, unknown>): void
}

// ── Driver ────────────────────────────────────────
interface Driver {
  get(key: string): Promise<Raw | undefined>
  set(key: string, raw: Raw): Promise<void>
  del(key: string): Promise<void>
  has(key: string): Promise<boolean>
  keys?(): Promise<string[]>
  dispose?(): void
  available?(): boolean | Promise<boolean>
  subscribe?(key: string, fn: (signal: ChangeSignal) => void): () => void
}

interface ChangeSignal { key: string; op: 'set' | 'del'; source: 'self' | 'external' }
interface Raw { $v: unknown; $m?: Record<string, Record<string, unknown>> }

// ── Driver（独立实现，atorage/drivers）────────────
memoryDriver / localStorageDriver / sessionStorageDriver / indexedDBDriver
fallbackDriver(drivers: Driver[]): Driver
composeDriver(base: Driver, ...enhancers: ((d: Driver) => Driver)[]): Driver

// ── Driver 增强（atorage/drivers/enhancers）──────
crossTab(channel: string): (d: Driver) => Driver
cache(): (d: Driver) => Driver
retry(options?): (d: Driver) => Driver

// ── 值层插件（atorage/plugins）───────────────────
ttl(options) / versioned(options) / validate(options) / encrypt(options)
compress(options) / debounce(options) / lock(options) / logger(options) / offline(options)

// ── Scope ─────────────────────────────────────────
function createScope(name: string, parent?: Scope): Scope
interface Scope {
  name: string
  prefix: string
  clear(): Promise<ClearResult>
  dispose(options?: { destroyAtoms?: boolean }): void
  _register(cleaner: () => Promise<void>): () => void
}
interface ClearResult { errors: Error[] }

// ── 错误 ──────────────────────────────────────────
class StorageError extends Error {}
class AtomDisposedError extends Error {}

// ── 事件 ──────────────────────────────────────────
interface AtomChangeEventDetail<T> {
  value: T | undefined
  source: 'self' | 'external'
}

// ── utils（保留）─────────────────────────────────
// atorage/utils: snapshot, restore, clearByPrefix
// atorage/debug: raw, inspect
// atorage/test: testDriver
```

### 10.3 用户使用示例

```ts
import { atom, withDriver, withScope, withPlugins, createScope, defineAtom } from 'atorage';
import {
  composeDriver,
  fallbackDriver,
  localStorageDriver,
  sessionStorageDriver,
} from 'atorage/drivers';
import { crossTab, cache, retry } from 'atorage/drivers/enhancers';
import { ttl, encrypt } from 'atorage/plugins';

// 1. 基础
const token = atom<string>('token', withDriver(localStorageDriver()));

// 2. driver 增强（composeDriver 扁平管道）
const store = composeDriver(
  fallbackDriver([localStorageDriver(), sessionStorageDriver()]),
  retry(),
  cache(),
  crossTab('app-channel'),
);

// 3. scope + 值层插件
const session = createScope('session');
const secret = atom(
  'secret',
  withDriver(store),
  withScope(session),
  withPlugins(ttl({ days: 7 }), encrypt({ key })),
);

// 4. defineAtom 预设
const authAtom = defineAtom(withDriver(store), withScope(session), withPlugins(encrypt({ key })));
const user = authAtom<{ id: string }>('user');

// 5. computed 风格（peek 已砍，订阅 change 自维护）
let cached: string | undefined;
token.addEventListener('change', (e) => {
  cached = e.detail.value;
});
await token.get(); // 初始化

// 6. scope 管理
await session.clear(); // 清数据，atom 存活
session.dispose({ destroyAtoms: true }); // 注销 + 销毁 atom
```

## 11. 删除清单

为诚实计，列出本次决定**删除**的现有概念：

- `update()` 方法 + per-instance mutex（`core/mutex.ts`）
- `batch()` + 全局 batch 单例（`batch.ts`）
- `sync()` / `tabSync()` / `crossTabLock()` 中间件 + 模块全局池
- `refresh` 管道 + `requestWriteback` / `requestDelete` / `isWriteback` + ctx 相关字段
- `cached()` 中间件（已删，确认不复活）
- `peek()` 方法
- `getMeta()` 方法（meta 走插件命名空间，不暴露）
- `silent` 选项（不引入）
- driver 数组直接配置（被 `fallbackDriver` 取代）
- 洋葱中间件模型（对外；内部是否用洋葱兜底由实现决定）
- `core/degradation.ts`（逻辑搬进 `fallbackDriver`）
- `core/event-bus.ts`（已删，确认不复活）

## 12. 保留 + 进化清单

- **atom**（per-key 独立 handle）——核心不变
- **driver**（get/set/del/has/dispose + 新增 `subscribe`）
- **变换能力**（encrypt/compress/versioned/ttl/validate/debounce/logger）——改写成钩子插件
- **scope**（前缀 + cleaner 注册管理器 + 新增 dispose）
- **envelope** `{ $v, $m }`——meta 改 per-plugin 命名空间
- **降级**（沉进 `fallbackDriver`，atom 视野消失）
- **修饰器** withDriver/withScope/withPlugins + defineAtom
- **utils**（snapshot/restore/clearByPrefix）、**debug**（raw/inspect）、**test**（testDriver）

## 13. 后续待决（实现阶段细化）

1. **钩子调度的内部实现**——是否用洋葱兜底，由实现决定，对外是钩子模型。
2. **fallbackDriver 的版本号原子性**——并发 set 时版本号自增如何保证原子（per-atom 串行？还是 driver 内部锁？）。
3. **crossTab 的 channel 命名冲突**——多应用共存时的信道隔离策略。
4. **change 事件去重的具体窗口**——按 (key, op) 去重的时间窗口实现。
5. **IDB driver 的 schema 升级**——与值层 versioned 的关系（数据版本 vs backend schema）。
6. **ttl 过期的事件语义**——过期是读时判定（lazy），**默认不发 delete 也不发 change 事件**（driver 里数据还在，发 delete 会让订阅者误以为数据被删）。要主动清理+通知，用 ttl 插件的 `deleteOnExpire` 选项（调 del，发 delete）——默认 lazy 不发事件。

## 14. Breaking Changes（对 v0.0.4）

- `atom(key, ...modifiers)` 修饰器签名保留，但修饰器集合改变（withMiddleware → withPlugins）。
- `update()` / `peek()` / `batch()` / `getMeta()` 删除。
- 中间件（Middleware）→ 插件（AtomPlugin），接口重写。
- `sync`/`tabSync`/`crossTabLock` 中间件 → 删除（走 driver.subscribe + crossTab 增强）。
- `refresh`/`requestWriteback`/`requestDelete`/`isWriteback` → 删除。
- driver 数组配置 → 单 driver + fallbackDriver。
- `cached` 中间件 → 不复活（缓存走 driver 层 `cache()` 增强）。
- meta 从共享口袋 → 插件名命名空间。
- 错误从双通道（throw + event）→ 分离（throw 致命、event 非致命）。

---

## 附录：决策溯源（grilling 记录）

本设计经 9 轮 grilling 拷问沉淀，关键转折：

- **Q1**：纠正"像 ref = 内存真相"的误解，定为 driver 是真相。realm 被否决（过度设计）。
- **Q2**：协调从值管道外置，消除 refresh/writeback/isWriteback 三补丁的根因。
- **Q4**：fallback 沉进 driver；同 tab 跨实例 + 跨 tab 统一成 driver.subscribe 信号；跨实例锁不提供。
- **Q6**：洋葱中间件 → 实体生命周期钩子 + priority。encode/decode 自动逆序被否决（插件作者自负）。
- **Q7/Q8'**：update/batch 删除（孤岛下保证不了，留着是假装）。silent 一并删。
- **Q9**：undefined 单一语义（=不存在），set(undefined) 抛错。
- **§1**：钩子从实体出发，不为插件命名；缓存归 driver 层，peek 砍掉。
- **§2**：fallbackDriver 是独立 driver（非增强器）+ 版本号选最新 + 降级不切回；composeDriver 解决嵌套丑。
- **§3**：meta 按插件名命名空间隔离。
- **§4**：scope 管 atom 不碰 driver；错误模型分离；事件可靠性保证。
- **§5**：保留修饰器；命名规则统一（xxxDriver / xxx() / withXxx()）；两类插件用导入路径区分；PluginPack/withPack 砍掉（YAGNI，无真实跨层能力）。
- **审阅补充**：composeDriver enhancer 顺序敏感不自动排序；fallbackDriver.subscribe 降级切换逻辑（self 跟 active、external 聚合全部）；beforeRead 受控短路 escape hatch；ttl 过期默认 lazy 不发事件。

// ── Atom 事件 ─────────────────────────────────────
export interface AtomChangeEventDetail<T = unknown> {
  value: T | undefined;
  source: 'self' | 'external';
}

export interface AtomDeleteEventDetail {
  source: 'self' | 'external';
}

export interface AtomErrorEventDetail {
  error: Error;
}

// ── Driver 信号 ───────────────────────────────────
export interface ChangeSignal {
  key: string;
  op: 'set' | 'del';
  source: 'self' | 'external';
}

// ── envelope（存储格式）───────────────────────────
export interface Raw {
  $v: unknown;
  $m?: Record<string, Record<string, unknown>>;
}

// ── meta 命名空间访问器 ───────────────────────────
export interface NamespacedMeta {
  get(): Record<string, unknown> | undefined;
  set(meta: Record<string, unknown>): void;
}

// ── ctx ───────────────────────────────────────────
export interface WriteCtx {
  key: string;
  atomId: string;
  meta: NamespacedMeta;
  reportError(error: Error): void;
}

export interface ReadCtx {
  key: string;
  atomId: string;
  meta: NamespacedMeta;
  reportError(error: Error): void;
}

export interface DelCtx {
  key: string;
  atomId: string;
  reportError(error: Error): void;
}

// ── 插件 ──────────────────────────────────────────
export interface AtomPlugin<T = any> {
  name: string;
  priority?: number;
  beforeWrite?(value: T, ctx: WriteCtx): T | void | Promise<T | void>;
  afterWrite?(value: T, ctx: WriteCtx): void | Promise<void>;
  beforeRead?(ctx: ReadCtx): T | undefined | void | Promise<T | undefined | void>;
  afterRead?(raw: T | undefined, ctx: ReadCtx): T | undefined | Promise<T | undefined>;
  beforeDelete?(ctx: DelCtx): void | Promise<void>;
  afterDelete?(ctx: DelCtx): void | Promise<void>;
  onError?(error: Error, ctx: { key: string; atomId: string }): void;
}

// ── Driver ────────────────────────────────────────
export interface Driver {
  readonly name: string;
  get(key: string): Promise<Raw | undefined>;
  set(key: string, raw: Raw): Promise<void>;
  del(key: string): Promise<void>;
  has(key: string): Promise<boolean>;
  keys?(prefix?: string): Promise<string[]>;
  dispose?(): void | Promise<void>;
  available?(): boolean | Promise<boolean>;
  subscribe?(key: string, fn: (signal: ChangeSignal) => void): () => void;
}

// ── Scope ─────────────────────────────────────────
export interface ClearResult {
  errors: Error[];
}

export interface Scope {
  readonly name: string;
  readonly prefix: string;
  clear(): Promise<ClearResult>;
  dispose(options?: { destroyAtoms?: boolean }): void;
  /** @internal */
  _register(cleaner: () => Promise<void>): () => void;
}

// ── Atom ──────────────────────────────────────────
export interface Atom<T> extends EventTarget {
  readonly key: string;
  get(): Promise<T | undefined>;
  set(value: T): Promise<void>;
  del(): Promise<void>;
  has(): Promise<boolean>;
  dispose(): void;
}

// ── 配置与修饰器 ──────────────────────────────────
export interface AtomConfig<T = unknown> {
  readonly _phantom?: T;
  driver: Driver | null;
  scope: Scope | null;
  plugins: AtomPlugin<T>[];
}

export type AtomModifier<T = unknown> = (config: AtomConfig<T>) => AtomConfig<T>;

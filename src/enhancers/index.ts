export { cache } from './cache';
export { crossTab } from './cross-tab';
export { retry } from './retry';
export type { RetryOptions } from './retry';
// DriverEnhancer = callable + optional `layer` ('signal-source'|'transform'|'short-circuit')。
// 内置 enhancer 的 layer：crossTab=signal-source, retry=transform, cache=short-circuit。
export type { DriverEnhancer } from '../drivers/compose';

import type { Driver } from '../types';

// Spec §10.2: callable + optional layer property.
// TS 用 callable signature + layer 字段表达；工厂用 Object.assign(fn, { layer }) 构造实例。
export interface DriverEnhancer {
  layer?: 'signal-source' | 'transform' | 'short-circuit'; // 默认 'transform'
  (driver: Driver): Driver;
}

// layer 排序优先级：signal-source（最内）→ transform（中间）→ short-circuit（最外）。
// reduce 从左到右 = 从内到外包装，所以排序后第一个是最内层。
const LAYER_ORDER: Record<string, number> = {
  'signal-source': 0,
  transform: 1,
  'short-circuit': 2,
};

function layerRank(layer: DriverEnhancer['layer']): number {
  return LAYER_ORDER[layer ?? 'transform'] ?? LAYER_ORDER['transform']!;
}

export function composeDriver(base: Driver, ...enhancers: DriverEnhancer[]): Driver {
  if (enhancers.length === 0) return base;

  // 稳定排序：按 layer 升序（signal-source → transform → short-circuit），
  // 同 layer 内保持声明序（用带 index 的 stable sort）。
  const indexed = enhancers.map((e, i) => ({ e, i }));
  indexed.sort((a, b) => {
    const ra = layerRank(a.e.layer);
    const rb = layerRank(b.e.layer);
    if (ra !== rb) return ra - rb;
    return a.i - b.i; // stable: preserve declaration order within same layer
  });

  return indexed.reduce((driver, { e }) => e(driver), base);
}

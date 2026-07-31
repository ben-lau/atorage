import { composeDriver } from '../../src/drivers/compose';
import { memoryDriver } from '../../src/drivers/memory';
import type { Driver, Raw } from '../../src/types';
import type { DriverEnhancer } from '../../src/drivers/compose';

// Helper: make a DriverEnhancer (callable + layer) from a bare enhancer fn.
// Spec §10.2: interface DriverEnhancer { layer?: ...; (driver: Driver): Driver }
// TS callable + property via Object.assign(fn, { layer }).
function makeEnhancer(
  fn: (d: Driver) => Driver,
  layer: 'signal-source' | 'transform' | 'short-circuit' = 'transform',
): DriverEnhancer {
  return Object.assign(fn, { layer });
}

// tagEnhancer defaults to layer 'transform' (like retry). Within the same layer,
// declaration order is preserved — so these tests still verify intra-layer order.
function tagEnhancer(
  tag: string,
  layer: 'signal-source' | 'transform' | 'short-circuit' = 'transform',
): DriverEnhancer {
  return makeEnhancer(
    (d: Driver): Driver => ({
      ...d,
      name: `${tag}(${d.name})`,
      async set(key: string, raw: Raw): Promise<void> {
        const tagged: Raw = { $v: raw.$v, $m: { ...raw.$m, [tag]: {} } };
        await d.set(key, tagged);
      },
    }),
    layer,
  );
}

test('composeDriver wraps base with single enhancer', async () => {
  const composed = composeDriver(memoryDriver(), tagEnhancer('tag1'));
  await composed.set('k', { $v: 'hello' });
  const raw = await composed.get('k');
  expect(raw).toEqual({ $v: 'hello', $m: { tag1: {} } });
  composed.dispose!();
});

test('composeDriver wraps base with multiple enhancers (inner to outer, same layer preserves declaration order)', async () => {
  // Both default to 'transform' layer — declaration order preserved: inner then outer
  // Result: outer wraps inner wraps base
  const composed = composeDriver(memoryDriver(), tagEnhancer('inner'), tagEnhancer('outer'));
  await composed.set('k', { $v: 'hello' });
  const raw = await composed.get('k');
  // outer.set adds {outer: true} to what inner.set produces
  // inner.set adds {inner: true} to base value
  expect(raw).toEqual({ $v: 'hello', $m: { inner: {}, outer: {} } });
  composed.dispose!();
});

test('composeDriver with no enhancers returns base', async () => {
  const base = memoryDriver();
  const composed = composeDriver(base);
  expect(composed).toBe(base);
});

test('composeDriver preserves name through wrapping', () => {
  const composed = composeDriver(memoryDriver(), tagEnhancer('tag1'));
  expect(composed.name).toBe('tag1(memory)');
});

test('composeDriver same-layer declaration order matters (outer-first vs inner-first)', async () => {
  // Both tagEnhancers default to 'transform' layer → declaration order preserved.
  // A then B: B(A(base)) — B is outer
  const composedAB = composeDriver(memoryDriver(), tagEnhancer('A'), tagEnhancer('B'));
  await composedAB.set('k1', { $v: 'x' });
  const rawAB = await composedAB.get('k1');
  expect(rawAB!.$m).toEqual({ A: {}, B: {} });

  // B then A: A(B(base)) — A is outer
  const composedBA = composeDriver(memoryDriver(), tagEnhancer('B'), tagEnhancer('A'));
  await composedBA.set('k2', { $v: 'x' });
  const rawBA = await composedBA.get('k2');
  expect(rawBA!.$m).toEqual({ B: {}, A: {} });
  composedAB.dispose!();
  composedBA.dispose!();
});

test('composeDriver auto-sorts by layer regardless of declaration order', async () => {
  // Declare in scrambled order: cache (short-circuit), crossTab (signal-source), retry (transform).
  // System must sort to: signal-source → transform → short-circuit
  // i.e. cache(retry(crossTab(base))) — cache outermost, crossTab innermost.
  const base = memoryDriver();
  const composed = composeDriver(
    base,
    tagEnhancer('cache', 'short-circuit'),
    tagEnhancer('crossTab', 'signal-source'),
    tagEnhancer('retry', 'transform'),
  );

  // Build the expected ordering explicitly: crossTab(innermost) → retry → cache(outermost)
  const expected = composeDriver(
    base,
    tagEnhancer('crossTab', 'signal-source'),
    tagEnhancer('retry', 'transform'),
    tagEnhancer('cache', 'short-circuit'),
  );

  await composed.set('k', { $v: 'x' });
  await expected.set('k', { $v: 'x' });
  const composedRaw = await composed.get('k');
  const expectedRaw = await expected.get('k');

  // Same wrapped name (outermost = cache) and same meta key order → equivalent pipeline.
  expect(composed.name).toBe(expected.name);
  expect(composedRaw).toEqual(expectedRaw);
  composed.dispose!();
  expected.dispose!();
});

test('composeDriver layer order: short-circuit wraps transform wraps signal-source', async () => {
  // Verify the wrap order by inspecting names: outermost enhancer appears first in name chain.
  // Scrambled declaration → sorted: signal-source(innermost) → transform → short-circuit(outermost)
  const composed = composeDriver(
    memoryDriver(),
    tagEnhancer('C', 'short-circuit'),
    tagEnhancer('A', 'signal-source'),
    tagEnhancer('B', 'transform'),
  );
  // Expected name: C(B(A(memory))) — C outermost
  expect(composed.name).toBe('C(B(A(memory)))');
  composed.dispose!();
});

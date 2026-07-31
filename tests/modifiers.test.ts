import { withDriver, withScope, withPlugins } from '../src/modifiers';
import { memoryDriver } from '../src/drivers/memory';
import { createScope } from '../src/scope';
import type { AtomConfig, AtomPlugin } from '../src/types';

function emptyConfig(): AtomConfig {
  return { driver: null, scope: null, plugins: [] };
}

const dummyPlugin: AtomPlugin = { name: 'dummy' };

test('withDriver sets driver', () => {
  const d = memoryDriver();
  const config = withDriver(d)(emptyConfig());
  expect(config.driver).toBe(d);
});

test('withScope sets scope', () => {
  const s = createScope('auth');
  const config = withScope(s)(emptyConfig());
  expect(config.scope).toBe(s);
});

test('withPlugins appends plugins', () => {
  const config = withPlugins(dummyPlugin)(emptyConfig());
  expect(config.plugins).toEqual([dummyPlugin]);
});

test('withPlugins appends multiple plugins', () => {
  const p1: AtomPlugin = { name: 'a' };
  const p2: AtomPlugin = { name: 'b' };
  const config = withPlugins(p1, p2)(emptyConfig());
  expect(config.plugins).toEqual([p1, p2]);
});

test('modifiers compose', () => {
  const d = memoryDriver();
  const s = createScope('auth');
  const config = [withDriver(d), withScope(s), withPlugins(dummyPlugin)].reduce(
    (cfg, mod) => mod(cfg),
    emptyConfig(),
  );

  expect(config.driver).toBe(d);
  expect(config.scope).toBe(s);
  expect(config.plugins).toEqual([dummyPlugin]);
});

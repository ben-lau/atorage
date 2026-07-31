import { inspect } from '../../src/debug/inspect';
import { raw } from '../../src/debug/raw';
import { memoryDriver } from '../../src/drivers/memory';
import { atom } from '../../src/atom';
import { withDriver, withPlugins } from '../../src/modifiers';
import { ttl } from '../../src/plugins/ttl';

describe('inspect', () => {
  it('returns exists=false for non-existent key', async () => {
    const driver = memoryDriver();

    const result = await inspect(driver, 'missing');

    expect(result).toEqual({
      exists: false,
      raw: undefined,
      value: undefined,
      meta: {},
    });

    await driver.dispose();
  });

  it('returns wrapped value for atom write without plugins', async () => {
    const driver = memoryDriver();
    const a = atom('plain', withDriver(driver));

    await a.set('hello');

    const result = await inspect(driver, a.key);

    expect(result.exists).toBe(true);
    expect(result.raw).toEqual({ $v: 'hello' });
    expect(result.value).toBe('hello');
    expect(result.meta).toEqual({});

    a.dispose();
    await driver.dispose();
  });

  it('returns wrapped value with meta for atom write with ttl', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    vi.setSystemTime(now);

    const driver = memoryDriver();
    const a = atom('ttl-key', withDriver(driver), withPlugins(ttl(1000)));

    await a.set('hello');

    const result = await inspect(driver, a.key);

    expect(result.exists).toBe(true);
    expect(result.raw?.$v).toBe('hello');
    // ttl stores its meta under the 'ttl' namespace within $m
    expect(result.raw?.$m).toBeDefined();
    expect(typeof (result.raw?.$m as Record<string, unknown>)?.ttl?.exp).toBe('number');
    expect(result.value).toBe('hello');

    a.dispose();
    await driver.dispose();
    vi.useRealTimers();
  });

  it('returns unwrapped value for raw.set write', async () => {
    const driver = memoryDriver();
    const key = 'plain';

    await raw.set(driver, key, { hello: 'world' });

    const result = await inspect(driver, key);

    expect(result.exists).toBe(true);
    expect(result.raw).toEqual({ hello: 'world' });
    expect(result.value).toEqual({ hello: 'world' });
    expect(result.meta).toEqual({});

    await driver.dispose();
  });
});

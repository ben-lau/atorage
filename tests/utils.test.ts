import { snapshot, restore, clearByPrefix } from '../src/utils';
import { memoryDriver } from '../src/drivers/memory';
import type { Raw } from '../src/types';

test('snapshot captures all keys', async () => {
  const driver = memoryDriver();
  await driver.set('a', { $v: 1 });
  await driver.set('b', { $v: 2 });

  const result = await snapshot({ driver });

  expect(Object.keys(result).sort()).toEqual(['a', 'b']);
  expect(result.a).toEqual({ $v: 1 });
  expect(result.b).toEqual({ $v: 2 });
  driver.dispose!();
});

test('snapshot with prefix filters keys', async () => {
  const driver = memoryDriver();
  await driver.set('user:1', { $v: 'alice' });
  await driver.set('user:2', { $v: 'bob' });
  await driver.set('post:1', { $v: 'hello' });

  const result = await snapshot({ driver, prefix: 'user:' });

  expect(Object.keys(result).sort()).toEqual(['user:1', 'user:2']);
  driver.dispose!();
});

test('snapshot returns empty for no keys', async () => {
  const driver = memoryDriver();
  const result = await snapshot({ driver });
  expect(result).toEqual({});
  driver.dispose!();
});

test('restore writes data to driver', async () => {
  const driver = memoryDriver();
  const data: Record<string, Raw> = {
    a: { $v: 1 },
    b: { $v: 'hello' },
  };

  await restore(data, { driver });

  expect(await driver.get('a')).toEqual({ $v: 1 });
  expect(await driver.get('b')).toEqual({ $v: 'hello' });
  driver.dispose!();
});

test('restore with empty data does nothing', async () => {
  const driver = memoryDriver();
  await restore({}, { driver });
  expect(await driver.keys!()).toEqual([]);
  driver.dispose!();
});

test('clearByPrefix removes matching keys', async () => {
  const driver = memoryDriver();
  await driver.set('user:1', { $v: 'a' });
  await driver.set('user:2', { $v: 'b' });
  await driver.set('post:1', { $v: 'c' });

  const count = await clearByPrefix('user:', { driver });

  expect(count).toBe(2);
  expect(await driver.keys!()).toEqual(['post:1']);
  driver.dispose!();
});

test('clearByPrefix returns 0 for no matches', async () => {
  const driver = memoryDriver();
  const count = await clearByPrefix('nonexistent:', { driver });
  expect(count).toBe(0);
  driver.dispose!();
});

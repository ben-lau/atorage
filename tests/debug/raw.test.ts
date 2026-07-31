import { raw } from '../../src/debug/raw';
import { memoryDriver } from '../../src/drivers/memory';
import type { Raw } from '../../src/types';

test('raw.get reads directly from driver', async () => {
  const driver = memoryDriver();
  await driver.set('k', { $v: 'hello', $m: { ttl: { exp: 123 } } });
  const result = await raw.get(driver, 'k');
  expect(result).toEqual({ $v: 'hello', $m: { ttl: { exp: 123 } } });
  driver.dispose!();
});

test('raw.set writes directly to driver', async () => {
  const driver = memoryDriver();
  const data: Raw = { $v: 'direct' };
  await raw.set(driver, 'k', data);
  expect(await driver.get('k')).toEqual(data);
  driver.dispose!();
});

test('raw.del deletes directly', async () => {
  const driver = memoryDriver();
  await driver.set('k', { $v: 'x' });
  await raw.del(driver, 'k');
  expect(await driver.get('k')).toBeUndefined();
  driver.dispose!();
});

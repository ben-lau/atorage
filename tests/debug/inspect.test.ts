import { inspect } from '../../src/debug/inspect';
import { memoryDriver } from '../../src/drivers/memory';

test('inspect returns exists=false for missing key', async () => {
  const driver = memoryDriver();
  const result = await inspect(driver, 'missing');
  expect(result.exists).toBe(false);
  expect(result.value).toBeUndefined();
  driver.dispose!();
});

test('inspect unwraps envelope', async () => {
  const driver = memoryDriver();
  await driver.set('k', { $v: 'hello', $m: { ttl: { exp: 999 } } });
  const result = await inspect(driver, 'k');
  expect(result.exists).toBe(true);
  expect(result.value).toBe('hello');
  expect(result.meta).toEqual({ ttl: { exp: 999 } });
  driver.dispose!();
});

test('inspect handles bare value (no envelope)', async () => {
  const driver = memoryDriver();
  await driver.set('k', { $v: 'bare' });
  const result = await inspect(driver, 'k');
  expect(result.exists).toBe(true);
  expect(result.value).toBe('bare');
  expect(result.meta).toEqual({});
  driver.dispose!();
});

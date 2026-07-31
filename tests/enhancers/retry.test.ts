import { retry } from '../../src/enhancers/retry';
import { memoryDriver } from '../../src/drivers/memory';
import type { Raw, Driver } from '../../src/types';

function flakyDriver(
  getFailTimes: number,
  setFailTimes: number,
): { driver: Driver; getFailCount: () => number; setFailCount: () => number } {
  let getFails = getFailTimes;
  let setFails = setFailTimes;
  const base = memoryDriver();
  return {
    getFailCount: () => getFailTimes - getFails,
    setFailCount: () => setFailTimes - setFails,
    driver: {
      ...base,
      name: 'flaky',
      async get(key: string) {
        if (getFails > 0) {
          getFails--;
          throw new Error('transient');
        }
        return base.get(key);
      },
      async set(key: string, raw: Raw) {
        if (setFails > 0) {
          setFails--;
          throw new Error('transient');
        }
        return base.set(key, raw);
      },
      // memoryDriver returns a new object from set() — ensure the retried
      // impl passes through the actual return value (void/Promise<void>).
    },
  };
}

test('retry succeeds after transient failures on set', async () => {
  const { driver, setFailCount } = flakyDriver(0, 2);
  const retried = retry({ attempts: 3, delay: 0 })(driver);

  await retried.set('k', { $v: 'hello' });
  expect(setFailCount()).toBe(2);
  expect(await retried.get('k')).toEqual({ $v: 'hello' });
  retried.dispose!();
});

test('retry succeeds after transient failures on get', async () => {
  const { driver, getFailCount } = flakyDriver(1, 0);
  const retried = retry({ attempts: 3, delay: 0 })(driver);

  await driver.set('k', { $v: 'data' });
  const result = await retried.get('k');
  expect(result).toEqual({ $v: 'data' });
  expect(getFailCount()).toBe(1);
  retried.dispose!();
});

test('retry throws after exhausting attempts', async () => {
  const { driver } = flakyDriver(0, 10);
  const retried = retry({ attempts: 2, delay: 0 })(driver);

  await expect(retried.set('k', { $v: 'x' })).rejects.toThrow('transient');
  retried.dispose!();
});

test('retry with default options (3 attempts)', async () => {
  const { driver, setFailCount } = flakyDriver(0, 2);
  const retried = retry()(driver);

  await retried.set('k', { $v: 'x' });
  expect(setFailCount()).toBe(2);
  retried.dispose!();
});

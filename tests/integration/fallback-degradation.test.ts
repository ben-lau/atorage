import { atom } from '../../src/atom';
import { withDriver } from '../../src/modifiers';
import { fallbackDriver } from '../../src/drivers/fallback';
import { memoryDriver } from '../../src/drivers/memory';
import type { Driver } from '../../src/types';

function failingDriver(): Driver {
  return {
    name: 'failing',
    async get() {
      throw new Error('down');
    },
    async set() {
      throw new Error('down');
    },
    async del() {
      throw new Error('down');
    },
    async has() {
      throw new Error('down');
    },
    async keys() {
      return [];
    },
    available() {
      return true;
    },
  };
}

test('atom with fallbackDriver degrades on failure', async () => {
  const fb = fallbackDriver([failingDriver(), memoryDriver()]);
  const a = atom<string>('k', withDriver(fb));

  await a.set('hello');
  expect(await a.get()).toBe('hello');
  a.dispose();
});

test('fallbackDriver picks highest version on init', async () => {
  const d1 = memoryDriver();
  const d2 = memoryDriver();

  await d1.set('k', { $v: 'old', $m: { __driver: { ver: 1 } } });
  await d2.set('k', { $v: 'new', $m: { __driver: { ver: 5 } } });

  const fb = fallbackDriver([d1, d2]);
  const a = atom<string>('k', withDriver(fb));

  expect(await a.get()).toBe('new');
  a.dispose();
});

test('fallbackDriver does not switch back after recovery', async () => {
  let down = true;
  const flaky: Driver = {
    name: 'flaky',
    async get() {
      if (down) throw new Error('down');
      return undefined;
    },
    async set() {
      if (down) throw new Error('down');
    },
    async del() {
      if (down) throw new Error('down');
    },
    async has() {
      if (down) throw new Error('down');
      return false;
    },
    async keys() {
      return [];
    },
    available() {
      return true;
    },
  };
  const backup = memoryDriver();
  const fb = fallbackDriver([flaky, backup]);
  const a = atom<string>('k', withDriver(fb));

  await a.set('data');
  down = false; // flaky recovers

  // should still read from backup
  expect(await a.get()).toBe('data');
  a.dispose();
});

test('composeDriver + fallbackDriver + crossTab compose', async () => {
  const { composeDriver } = await import('../../src/drivers/compose');
  const { crossTab } = await import('../../src/enhancers/cross-tab');

  const store = composeDriver(
    fallbackDriver([failingDriver(), memoryDriver()]),
    crossTab('integration-test'),
  );

  const a = atom<string>('k', withDriver(store));
  await a.set('works');
  expect(await a.get()).toBe('works');
  a.dispose();
});

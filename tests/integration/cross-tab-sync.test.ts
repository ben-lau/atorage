// @vitest-environment happy-dom
import { atom } from '../../src/atom';
import { withDriver } from '../../src/modifiers';
import { memoryDriver } from '../../src/drivers/memory';
import { composeDriver } from '../../src/drivers/compose';
import { crossTab } from '../../src/enhancers/cross-tab';

test('crossTab: set in atom-a notifies atom-b via BroadcastChannel', async () => {
  const channel = 'test-tab-sync';
  const sharedStore = memoryDriver();
  const driverA = composeDriver(sharedStore, crossTab(channel));
  const driverB = composeDriver(sharedStore, crossTab(channel));

  const a = atom<string>('k', withDriver(driverA));
  const b = atom<string>('k', withDriver(driverB));

  const bChanges: unknown[] = [];
  b.addEventListener('change', (e) => bChanges.push((e as CustomEvent).detail));

  await a.set('from-tab-a');

  await new Promise((r) => setTimeout(r, 50));

  expect(bChanges.length).toBeGreaterThanOrEqual(1);
  const externalChange = bChanges.find((c: any) => c.source === 'external');
  expect(externalChange).toBeDefined();
  expect(externalChange).toMatchObject({ value: 'from-tab-a', source: 'external' });

  a.dispose();
  b.dispose();
});

test('crossTab: del in atom-a notifies atom-b', async () => {
  const channel = 'test-tab-del';
  const sharedStore = memoryDriver();
  const driverA = composeDriver(sharedStore, crossTab(channel));
  const driverB = composeDriver(sharedStore, crossTab(channel));

  const a = atom<string>('k', withDriver(driverA));
  const b = atom<string>('k', withDriver(driverB));
  await a.set('data');

  const bDeletes: unknown[] = [];
  b.addEventListener('delete', (e) => bDeletes.push((e as CustomEvent).detail));

  await a.del();

  await new Promise((r) => setTimeout(r, 50));
  expect(bDeletes.length).toBeGreaterThanOrEqual(1);

  a.dispose();
  b.dispose();
});

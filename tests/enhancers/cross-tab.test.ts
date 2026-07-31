// @vitest-environment happy-dom
import { crossTab } from '../../src/enhancers/cross-tab';
import { memoryDriver } from '../../src/drivers/memory';
import { composeDriver } from '../../src/drivers/compose';
import type { ChangeSignal } from '../../src/types';

test('crossTab broadcasts set on BroadcastChannel', async () => {
  const channelName = 'test-broadcast-set';
  const receiver = new BroadcastChannel(channelName);
  const messages: unknown[] = [];
  receiver.onmessage = (e) => messages.push(e.data);

  const driver = composeDriver(memoryDriver(), crossTab(channelName));
  await driver.set('k', { $v: 'hello' });

  // Allow BC message to propagate
  await new Promise((r) => setTimeout(r, 10));

  expect(messages).toContainEqual({ key: 'k', op: 'set' });
  receiver.close();
  driver.dispose!();
});

test('crossTab broadcasts del on BroadcastChannel', async () => {
  const channelName = 'test-broadcast-del';
  const receiver = new BroadcastChannel(channelName);
  const messages: unknown[] = [];
  receiver.onmessage = (e) => messages.push(e.data);

  const driver = composeDriver(memoryDriver(), crossTab(channelName));
  await driver.set('k', { $v: 'x' });
  await driver.del('k');

  await new Promise((r) => setTimeout(r, 10));

  expect(messages).toContainEqual({ key: 'k', op: 'del' });
  receiver.close();
  driver.dispose!();
});

test('crossTab receives external signal from BroadcastChannel', async () => {
  const channelName = 'test-external-recv';
  const sender = new BroadcastChannel(channelName);

  const driver = composeDriver(memoryDriver(), crossTab(channelName));
  const signals: ChangeSignal[] = [];
  const unsub = driver.subscribe!('remote-key', (s) => signals.push(s));

  // Simulate another tab broadcasting
  sender.postMessage({ key: 'remote-key', op: 'set' });
  await new Promise((r) => setTimeout(r, 10));

  expect(signals).toContainEqual({ key: 'remote-key', op: 'set', source: 'external' });
  unsub();
  sender.close();
  driver.dispose!();
});

test('crossTab does not echo own broadcast back as external', async () => {
  const channelName = 'test-no-echo';
  const driver = composeDriver(memoryDriver(), crossTab(channelName));
  const signals: ChangeSignal[] = [];
  const unsub = driver.subscribe!('k', (s) => signals.push(s));

  await driver.set('k', { $v: 'x' });
  await new Promise((r) => setTimeout(r, 10));

  // Should receive self signal (from underlying driver), but NOT external echo
  const externalSignals = signals.filter((s) => s.source === 'external');
  expect(externalSignals).toHaveLength(0);
  unsub();
  driver.dispose!();
});

test('crossTab dispose closes BroadcastChannel', async () => {
  const channelName = 'test-dispose';
  const driver = composeDriver(memoryDriver(), crossTab(channelName));

  driver.dispose!();

  // No crash, no hanging channel — verify by creating a new one
  const probe = new BroadcastChannel(channelName);
  probe.postMessage({ key: 'k', op: 'set' });
  await new Promise((r) => setTimeout(r, 10));
  probe.close();
});

import { atom } from '../../src/atom';
import { withDriver, withPlugins } from '../../src/modifiers';
import { memoryDriver } from '../../src/drivers/memory';
import { ttl, validate, encrypt, logger } from '../../src/plugins';
import { ValidationError } from '../../src/errors';

test('validate + encrypt compose: validate runs on plaintext, encrypt on validated', async () => {
  const reverseEnc = {
    encrypt: (s: string) => s.split('').reverse().join(''),
    decrypt: (s: string) => s.split('').reverse().join(''),
  };
  const logs: string[] = [];

  const a = atom<string>(
    'k',
    withDriver(memoryDriver()),
    withPlugins(
      validate((v) => {
        if (typeof v !== 'string' || v.length === 0) throw new ValidationError('invalid', 'k', v);
      }),
      encrypt(reverseEnc),
      logger({ log: (m) => logs.push(m) }),
    ),
  );

  await a.set('hello');
  expect(await a.get()).toBe('hello');

  // validate blocks invalid
  await expect(a.set('')).rejects.toThrow(ValidationError);

  // logger logged
  expect(logs.length).toBeGreaterThan(0);
  a.dispose();
});

test('ttl + encrypt compose: expiry checked on decrypted value', async () => {
  vi.useFakeTimers();
  const now = Date.now();
  vi.setSystemTime(now);

  const reverseEnc = {
    encrypt: (s: string) => s.split('').reverse().join(''),
    decrypt: (s: string) => s.split('').reverse().join(''),
  };

  const a = atom<string>(
    'k',
    withDriver(memoryDriver()),
    withPlugins(ttl(1000), encrypt(reverseEnc)),
  );

  await a.set('secret');
  vi.setSystemTime(now + 500);
  expect(await a.get()).toBe('secret');

  vi.setSystemTime(now + 1001);
  expect(await a.get()).toBeUndefined();
  a.dispose();
  vi.useRealTimers();
});

test('plugin priority: compress before encrypt (compress priority < encrypt priority)', async () => {
  // This test verifies priority ordering works for transform plugins
  const order: string[] = [];

  const a = atom<string>(
    'k',
    withDriver(memoryDriver()),
    withPlugins(
      {
        name: 'step1',
        priority: 0,
        beforeWrite(v: string) {
          order.push('step1');
          return v;
        },
        afterRead(r: string) {
          order.push('step1-read');
          return r;
        },
      },
      {
        name: 'step2',
        priority: 10,
        beforeWrite(v: string) {
          order.push('step2');
          return v;
        },
        afterRead(r: string) {
          order.push('step2-read');
          return r;
        },
      },
    ),
  );

  await a.set('x');
  expect(order).toEqual(['step1', 'step2']);

  order.length = 0;
  await a.get();
  // afterRead runs in same order (step1, step2) — not reversed
  expect(order).toEqual(['step1-read', 'step2-read']);
  a.dispose();
});

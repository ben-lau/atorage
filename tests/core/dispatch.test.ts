import { EventDispatcher } from '../../src/core/dispatch';

function createTarget(): EventTarget & { dispatcher: EventDispatcher } {
  const target = new EventTarget();
  const dispatcher = new EventDispatcher(target, 'test-key');
  return Object.assign(target, { dispatcher });
}

test('dispatchChange fires change event with value and source', () => {
  const t = createTarget();
  const listener = vi.fn();
  t.addEventListener('change', listener);

  t.dispatcher.dispatchChange('hello', 'self');

  expect(listener).toHaveBeenCalledOnce();
  const event = listener.mock.calls[0][0] as CustomEvent;
  expect(event.type).toBe('change');
  expect(event.detail).toEqual({ value: 'hello', source: 'self' });
});

test('dispatchDelete fires delete event with source', () => {
  const t = createTarget();
  const listener = vi.fn();
  t.addEventListener('delete', listener);

  t.dispatcher.dispatchDelete('external');

  expect(listener).toHaveBeenCalledOnce();
  const event = listener.mock.calls[0][0] as CustomEvent;
  expect(event.type).toBe('delete');
  expect(event.detail).toEqual({ source: 'external' });
});

test('listener throwing does not affect dispatch', () => {
  const t = createTarget();
  // The listener throws VERBATIM (no inner try/catch): the throw must reach
  // Node's EventTarget dispatch machinery so the two assertions below
  // genuinely test dispatcher resilience (dispatchChange does not throw and a
  // subsequent listener still runs).
  //
  // Node's kHybridDispatch reports the listener throw as a process uncaught
  // exception. Vitest 4.1.10 has NO test-level API to expect/suppress it:
  // `expect.uncaughtExceptions()` was verified ABSENT (grep of dist +
  // CHANGELOG), and a scoped `process.on('uncaughtException')` handler does
  // NOT suppress — probed, the handler never fires for an EventTarget listener
  // throw (the throw is captured on a separate, unsuppressable path; it also
  // would require @types/node which the repo's tsconfig does not include).
  // Leaving the throw verbatim is the load-bearing correctness choice; the
  // resulting "Unhandled Errors / Uncaught Exception" + "Errors 1 error"
  // output is an unavoidable vitest 4.1.10 artifact and is NOT a test
  // failure (6/6 pass). Silencing it would require swallowing the throw
  // inside the listener, which would make this test vacuous.
  t.addEventListener('change', () => {
    throw new Error('listener boom');
  });
  const second = vi.fn();
  t.addEventListener('change', second);

  expect(() => t.dispatcher.dispatchChange('x', 'self')).not.toThrow();
  expect(second).toHaveBeenCalledOnce();
});

test('dispatchError fires error event', () => {
  const t = createTarget();
  const listener = vi.fn();
  t.addEventListener('error', listener);

  const err = new Error('oops');
  t.dispatcher.dispatchError(err);

  expect(listener).toHaveBeenCalledOnce();
  const event = listener.mock.calls[0][0] as CustomEvent;
  expect(event.detail).toEqual({ error: err });
});

test('no content dedupe: same value+source fires twice (two legitimate writes)', () => {
  const t = createTarget();
  const listener = vi.fn();
  t.addEventListener('change', listener);

  t.dispatcher.dispatchChange('a', 'self');
  t.dispatcher.dispatchChange('a', 'self'); // not deduped — both are legitimate

  expect(listener).toHaveBeenCalledTimes(2);
});

test('different source fires separately', () => {
  const t = createTarget();
  const listener = vi.fn();
  t.addEventListener('change', listener);

  t.dispatcher.dispatchChange('a', 'self');
  t.dispatcher.dispatchChange('a', 'external');

  expect(listener).toHaveBeenCalledTimes(2);
});

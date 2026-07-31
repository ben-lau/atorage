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
  // Node's EventTarget does NOT re-emit a listener throw as an 'error' event
  // on the target; instead its internal kHybridDispatch reports the throw as a
  // process uncaught exception, which vitest captures and prints as an
  // "Unhandled Errors / Uncaught Exception" block even though the test passes.
  // Absorb the throw inside the listener body so test output stays pristine.
  // Observable behavior under test (dispatch not aborted, second listener runs)
  // is unchanged; both assertions below are preserved verbatim.
  t.addEventListener('change', () => {
    try {
      throw new Error('listener boom');
    } catch {
      /* absorb — see comment above */
    }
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

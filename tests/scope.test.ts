import { createScope } from '../src/scope';

describe('createScope', () => {
  it('returns a Scope with the correct name and prefix', () => {
    const s = createScope('auth');
    expect(s.name).toBe('auth');
    expect(s.prefix).toBe('auth');
    s.dispose();
  });

  it('nested scope prefix includes parent', () => {
    const parent = createScope('app');
    const child = createScope('session', parent);
    expect(child.prefix).toBe('app:session');
    expect(child.name).toBe('session');
    parent.dispose();
    child.dispose();
  });

  it('is not an EventTarget', () => {
    const s = createScope('plain');
    expect('addEventListener' in s).toBe(false);
    s.dispose();
  });
});

describe('scope.clear', () => {
  it('clear calls registered cleaners', async () => {
    const s = createScope('test');
    const cleaner1 = vi.fn().mockResolvedValue(undefined);
    const cleaner2 = vi.fn().mockResolvedValue(undefined);
    s._register(cleaner1);
    s._register(cleaner2);

    const result = await s.clear();

    expect(cleaner1).toHaveBeenCalledOnce();
    expect(cleaner2).toHaveBeenCalledOnce();
    expect(result.errors).toEqual([]);
    s.dispose();
  });

  it('clear collects errors from failing cleaners', async () => {
    const s = createScope('test');
    const ok = vi.fn().mockResolvedValue(undefined);
    const boom = vi.fn().mockRejectedValue(new Error('boom'));
    s._register(ok);
    s._register(boom);

    const result = await s.clear();

    expect(ok).toHaveBeenCalledOnce();
    expect(boom).toHaveBeenCalledOnce();
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]!.message).toBe('boom');
    s.dispose();
  });

  it('clear wraps non-Error rejection reason into an Error', async () => {
    const s = createScope('test');
    const boom = vi.fn().mockRejectedValue('string-reason');
    s._register(boom);

    const result = await s.clear();

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toBeInstanceOf(Error);
    expect(result.errors[0]!.message).toBe('string-reason');
    s.dispose();
  });

  it('_register returns an unregister function', async () => {
    const s = createScope('test');
    const cleaner = vi.fn().mockResolvedValue(undefined);
    const unsub = s._register(cleaner);
    unsub();

    await s.clear();

    expect(cleaner).not.toHaveBeenCalled();
    s.dispose();
  });

  it('two scopes are independent', async () => {
    const a = createScope('auth');
    const b = createScope('session');
    const cleanerA = vi.fn().mockResolvedValue(undefined);
    const cleanerB = vi.fn().mockResolvedValue(undefined);
    a._register(cleanerA);
    b._register(cleanerB);

    await a.clear();

    expect(cleanerA).toHaveBeenCalledOnce();
    expect(cleanerB).not.toHaveBeenCalled();
    a.dispose();
    b.dispose();
  });

  it('clear after dispose is a safe no-op', async () => {
    const s = createScope('test');
    s.dispose();
    const result = await s.clear();
    expect(result.errors).toEqual([]);
  });
});

describe('scope.dispose', () => {
  it('dispose removes cleaners so subsequent clear is a no-op', async () => {
    const s = createScope('test');
    const cleaner = vi.fn().mockResolvedValue(undefined);
    s._register(cleaner);
    s.dispose();

    const result = await s.clear();

    expect(cleaner).not.toHaveBeenCalled();
    expect(result.errors).toEqual([]);
  });

  it('dispose is idempotent', () => {
    const s = createScope('test');
    expect(() => {
      s.dispose();
      s.dispose();
    }).not.toThrow();
  });

  it('dispose without destroyAtoms does NOT call cleaners (does not mutate data)', () => {
    const s = createScope('test');
    const cleaner = vi.fn().mockResolvedValue(undefined);
    s._register(cleaner);
    s.dispose();
    expect(cleaner).not.toHaveBeenCalled();
  });

  it('dispose with destroyAtoms calls cleaners', async () => {
    const s = createScope('test');
    const cleaner = vi.fn().mockResolvedValue(undefined);
    s._register(cleaner);
    s.dispose({ destroyAtoms: true });

    expect(cleaner).toHaveBeenCalledOnce();

    // subsequence clear is still safe
    const result = await s.clear();
    expect(result.errors).toEqual([]);
  });

  it('dispose with destroyAtoms is idempotent (no double-call on second dispose)', () => {
    const s = createScope('test');
    const cleaner = vi.fn().mockResolvedValue(undefined);
    s._register(cleaner);
    s.dispose({ destroyAtoms: true });
    s.dispose({ destroyAtoms: true });

    expect(cleaner).toHaveBeenCalledOnce();
  });

  it('late-register after dispose is dropped on next dispose (no call)', () => {
    const s = createScope('test');
    s.dispose();
    const cleaner = vi.fn().mockResolvedValue(undefined);
    // registering into a disposed scope: cleaner is never invoked by clear
    s._register(cleaner);
    // dispose again must be safe and not invoke cleaner
    s.dispose({ destroyAtoms: true });
    expect(cleaner).not.toHaveBeenCalled();
  });
});

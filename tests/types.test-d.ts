import { expectTypeOf, test } from 'vitest';
import type { Atom, AtomChangeEventDetail } from '../src/types';

test('Atom<T> has get/set/del/has/dispose only (no peek/update/batch/getMeta)', () => {
  expectTypeOf<Atom<string>>().toExtend<EventTarget>();
  expectTypeOf<Atom<string>['get']>().toEqualTypeOf<() => Promise<string | undefined>>();
  expectTypeOf<Atom<string>['set']>().toEqualTypeOf<(value: string) => Promise<void>>();
  expectTypeOf<Atom<string>['del']>().toEqualTypeOf<() => Promise<void>>();
  expectTypeOf<Atom<string>['has']>().toEqualTypeOf<() => Promise<boolean>>();
  expectTypeOf<Atom<string>['dispose']>().toEqualTypeOf<() => void>();
  expectTypeOf<Atom<string>>().not.toHaveProperty('peek');
  expectTypeOf<Atom<string>>().not.toHaveProperty('update');
  expectTypeOf<Atom<string>>().not.toHaveProperty('getMeta');
});

test('AtomChangeEventDetail has value and source', () => {
  expectTypeOf<AtomChangeEventDetail<string>>().toEqualTypeOf<{
    value: string | undefined;
    source: 'self' | 'external';
  }>();
});

import type { AtomModifier, AtomPlugin, Driver, Scope } from './types';

export function withDriver<T = unknown>(driver: Driver): AtomModifier<T> {
  return (config) => ({ ...config, driver });
}

export function withScope<T = unknown>(scope: Scope): AtomModifier<T> {
  return (config) => ({ ...config, scope });
}

export function withPlugins<T = unknown>(...plugins: AtomPlugin<T>[]): AtomModifier<T> {
  return (config) => ({ ...config, plugins: [...config.plugins, ...plugins] });
}

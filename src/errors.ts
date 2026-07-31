export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageError';
  }
}

export class AtomDisposedError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`Atom "${key}" has been disposed.`);
    this.name = 'AtomDisposedError';
    this.key = key;
  }
}

export class ValidationError extends Error {
  readonly key: string;
  readonly value: unknown;
  constructor(message: string, key: string, value: unknown) {
    super(message);
    this.name = 'ValidationError';
    this.key = key;
    this.value = value;
  }
}

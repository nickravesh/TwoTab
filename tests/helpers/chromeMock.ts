/**
 * Shared in-memory `chrome.*` mock for Vitest.
 *
 * Behaves like the real extension APIs where tests depend on it:
 * - Storage values are deep-cloned on every read and write (JSON), so code
 *   that mutates a fetched object without writing it back is caught.
 * - `get` accepts null/undefined, a key, a key list, or an object of defaults.
 * - `set`/`remove`/`clear` fire `chrome.storage.onChanged` with the area name.
 * - Write failures can be injected. Callback-style calls see the error on
 *   `chrome.runtime.lastError` only while the callback runs (as in Chrome);
 *   promise-style calls reject.
 * - `runtime.getURL` joins paths the way Chrome does (no double slash).
 *
 * Usage:
 *   const mock = installChromeMock({ local: { tabGroups: [] } });
 *   ...
 *   expect(mock.local.data.tabGroups).toHaveLength(1);
 *
 * `installChromeMock` uses `vi.stubGlobal`, and the Vitest config sets
 * `unstubGlobals: true`, so the global is removed after every test.
 */

import { vi } from 'vitest';
import type { BackupSnapshot, TabGroup } from '@/lib/storage';

type Json = Record<string, unknown>;
type AnyFn = (...args: any[]) => any;

const clone = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

// -----------------------------------------------------------------------------
// Events
// -----------------------------------------------------------------------------

export interface MockEvent<F extends AnyFn> {
  addListener: (cb: F) => void;
  removeListener: (cb: F) => void;
  hasListener: (cb: F) => boolean;
  hasListeners: () => boolean;
  /** Calls every listener with `args` and returns their results. */
  emit: (...args: Parameters<F>) => ReturnType<F>[];
  readonly listeners: F[];
}

export function createEvent<F extends AnyFn = AnyFn>(): MockEvent<F> {
  const listeners: F[] = [];
  return {
    addListener: (cb) => {
      if (!listeners.includes(cb)) listeners.push(cb);
    },
    removeListener: (cb) => {
      const i = listeners.indexOf(cb);
      if (i >= 0) listeners.splice(i, 1);
    },
    hasListener: (cb) => listeners.includes(cb),
    hasListeners: () => listeners.length > 0,
    emit: (...args) => [...listeners].map((cb) => cb(...args)),
    get listeners() {
      return listeners;
    },
  };
}

export type StorageChangeListener = (
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string
) => void;

// -----------------------------------------------------------------------------
// Storage area
// -----------------------------------------------------------------------------

export class MemoryStorageArea {
  private store = new Map<string, unknown>();

  /** When set, every write fails with this message (until cleared). */
  public failWritesWith: string | null = null;
  public writeCount = 0;
  public readCount = 0;

  constructor(
    public readonly areaName: 'local' | 'session' | 'sync',
    private readonly runtime: { lastError?: { message: string } },
    private readonly onChanged: MockEvent<StorageChangeListener>,
    initial?: Json
  ) {
    if (initial) this.seed(initial);
  }

  // ---- Chrome API ----------------------------------------------------------

  get = (
    keys?: string | string[] | Json | null,
    callback?: (items: Json) => void
  ): Promise<Json> => {
    this.readCount++;
    const result: Json = {};
    if (keys === null || keys === undefined) {
      for (const [k, v] of this.store) result[k] = clone(v);
    } else if (typeof keys === 'string') {
      if (this.store.has(keys)) result[keys] = clone(this.store.get(keys));
    } else if (Array.isArray(keys)) {
      for (const k of keys) if (this.store.has(k)) result[k] = clone(this.store.get(k));
    } else {
      for (const [k, fallback] of Object.entries(keys)) {
        result[k] = this.store.has(k) ? clone(this.store.get(k)) : clone(fallback);
      }
    }
    callback?.(result);
    return Promise.resolve(result);
  };

  set = (items: Json, callback?: () => void): Promise<void> => {
    this.writeCount++;
    if (this.failWritesWith) return this.fail(this.failWritesWith, callback);

    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const [k, v] of Object.entries(items)) {
      const oldValue = clone(this.store.get(k));
      const newValue = clone(v);
      this.store.set(k, newValue);
      changes[k] = oldValue === undefined ? { newValue: clone(newValue) } : { oldValue, newValue: clone(newValue) };
    }
    this.emitChanges(changes);
    callback?.();
    return Promise.resolve();
  };

  remove = (keys: string | string[], callback?: () => void): Promise<void> => {
    if (this.failWritesWith) return this.fail(this.failWritesWith, callback);
    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const k of Array.isArray(keys) ? keys : [keys]) {
      if (this.store.has(k)) {
        changes[k] = { oldValue: clone(this.store.get(k)) };
        this.store.delete(k);
      }
    }
    this.emitChanges(changes);
    callback?.();
    return Promise.resolve();
  };

  clear = (callback?: () => void): Promise<void> => {
    if (this.failWritesWith) return this.fail(this.failWritesWith, callback);
    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const [k, v] of this.store) changes[k] = { oldValue: clone(v) };
    this.store.clear();
    this.emitChanges(changes);
    callback?.();
    return Promise.resolve();
  };

  getBytesInUse = (
    _keys?: string | string[] | null,
    callback?: (bytes: number) => void
  ): Promise<number> => {
    let bytes = 0;
    for (const [k, v] of this.store) bytes += k.length + JSON.stringify(v).length;
    callback?.(bytes);
    return Promise.resolve(bytes);
  };

  // ---- Test helpers --------------------------------------------------------

  /** Writes values directly, without events or failure injection. */
  seed(values: Json): void {
    for (const [k, v] of Object.entries(values)) this.store.set(k, clone(v));
  }

  /** A deep copy of everything stored. */
  get data(): Record<string, any> {
    const out: Record<string, any> = {};
    for (const [k, v] of this.store) out[k] = clone(v);
    return out;
  }

  get tabGroups(): TabGroup[] {
    return (clone(this.store.get('tabGroups')) as TabGroup[] | undefined) ?? [];
  }

  get archivedGroups(): TabGroup[] {
    return (clone(this.store.get('archivedGroups')) as TabGroup[] | undefined) ?? [];
  }

  get snapshots(): BackupSnapshot[] {
    return (clone(this.store.get('_backupSnapshots')) as BackupSnapshot[] | undefined) ?? [];
  }

  reset(): void {
    this.store.clear();
    this.failWritesWith = null;
    this.writeCount = 0;
    this.readCount = 0;
  }

  // ---- Internals -----------------------------------------------------------

  private emitChanges(changes: Record<string, chrome.storage.StorageChange>): void {
    if (Object.keys(changes).length > 0) this.onChanged.emit(changes, this.areaName);
  }

  private fail(message: string, callback?: () => void): Promise<void> {
    if (callback) {
      // Chrome exposes lastError only for the duration of the callback.
      this.runtime.lastError = { message };
      try {
        callback();
      } finally {
        this.runtime.lastError = undefined;
      }
      return Promise.resolve();
    }
    return Promise.reject(new Error(message));
  }
}

// -----------------------------------------------------------------------------
// chrome global
// -----------------------------------------------------------------------------

export interface ChromeMockOptions {
  local?: Json;
  session?: Json;
  extensionId?: string;
  manifest?: Partial<chrome.runtime.Manifest>;
}

export interface ChromeMock {
  /** The object installed as `globalThis.chrome`. Extend it per test as needed. */
  chrome: any;
  local: MemoryStorageArea;
  session: MemoryStorageArea;
  onChanged: MockEvent<StorageChangeListener>;
  onMessage: MockEvent<AnyFn>;
}

export function createChromeMock(options: ChromeMockOptions = {}): ChromeMock {
  const extensionId = options.extensionId ?? 'test-extension-id';
  const runtime: any = {
    id: extensionId,
    lastError: undefined,
    getURL: vi.fn((path: string) => `chrome-extension://${extensionId}/${path.replace(/^\/+/, '')}`),
    getManifest: vi.fn(() => ({ manifest_version: 3, name: 'TwoTab', version: '0.0.0-test', ...options.manifest })),
    sendMessage: vi.fn((_message: unknown, callback?: (response: unknown) => void) => {
      callback?.(undefined);
      return Promise.resolve(undefined);
    }),
    onMessage: createEvent(),
    onInstalled: createEvent(),
    onStartup: createEvent(),
  };
  const onChanged = createEvent<StorageChangeListener>();
  const local = new MemoryStorageArea('local', runtime, onChanged, options.local);
  const session = new MemoryStorageArea('session', runtime, onChanged, options.session);

  const chromeObj: any = {
    runtime,
    storage: {
      local,
      session,
      onChanged,
    },
  };

  return { chrome: chromeObj, local, session, onChanged, onMessage: runtime.onMessage };
}

/** Creates a chrome mock and installs it as the `chrome` global for this test. */
export function installChromeMock(options: ChromeMockOptions = {}): ChromeMock {
  const mock = createChromeMock(options);
  vi.stubGlobal('chrome', mock.chrome);
  return mock;
}

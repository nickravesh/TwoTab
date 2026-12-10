import { describe, it, expect, afterEach, vi } from 'vitest';
import { storageQueue, StorageQueueReentrancyError, STORAGE_QUEUE_WATCHDOG_MS } from './storage';

describe('storageQueue', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('runs operations one at a time, in submission order', async () => {
    const events: string[] = [];
    const op = (name: string, ms: number) => () =>
      new Promise<string>((resolve) => {
        events.push(`start ${name}`);
        setTimeout(() => {
          events.push(`end ${name}`);
          resolve(name);
        }, ms);
      });

    const results = await Promise.all([storageQueue.enqueue(op('a', 20)), storageQueue.enqueue(op('b', 1))]);

    expect(results).toEqual(['a', 'b']);
    expect(events).toEqual(['start a', 'end a', 'start b', 'end b']);
  });

  it('keeps running after an operation rejects', async () => {
    await expect(storageQueue.enqueue(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(storageQueue.enqueue(async () => 'next')).resolves.toBe('next');
  });

  it('rejects a nested enqueue instead of deadlocking (test guard)', async () => {
    const outcome = await storageQueue.enqueue(async () => {
      await Promise.resolve();
      return storageQueue.enqueue(async () => 'inner').then(
        () => 'ran',
        (e) => e
      );
    });

    expect(outcome).toBeInstanceOf(StorageQueueReentrancyError);
    // The queue is still usable afterwards.
    await expect(storageQueue.enqueue(async () => 'after')).resolves.toBe('after');
  });

  it('does not treat a concurrent enqueue from outside as nested', async () => {
    let release!: () => void;
    const first = storageQueue.enqueue(() => new Promise<string>((r) => (release = () => r('first'))));
    const second = storageQueue.enqueue(async () => 'second');
    await Promise.resolve();
    release();

    await expect(Promise.all([first, second])).resolves.toEqual(['first', 'second']);
  });

  it('logs when an operation holds the queue past the watchdog limit', async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let release!: () => void;
    const held = storageQueue.enqueue(() => new Promise<void>((r) => (release = r)));
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(STORAGE_QUEUE_WATCHDOG_MS - 1);
    expect(error).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('held the write queue for over 30 s'));

    release();
    await held;
  });

  it('does not log for an operation that finishes in time', async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await storageQueue.enqueue(async () => 'quick');
    await vi.advanceTimersByTimeAsync(STORAGE_QUEUE_WATCHDOG_MS * 2);
    expect(error).not.toHaveBeenCalled();
  });
});

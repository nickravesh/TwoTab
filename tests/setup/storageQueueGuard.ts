// Makes a nested storageQueue.enqueue() fail loudly in tests instead of
// deadlocking. Node's AsyncLocalStorage follows the queued operation across
// awaits, so an enqueue made from inside it can be told apart from an
// unrelated concurrent one. Browsers have no such API, so production relies on
// the queue's watchdog instead (see storage.ts).
import { AsyncLocalStorage } from 'node:async_hooks';
import { setStorageQueueContextTracker } from '@/lib/storage';

const insideOperation = new AsyncLocalStorage<true>();

setStorageQueueContextTracker({
  run: (operation) => insideOperation.run(true, operation),
  isInsideOperation: () => insideOperation.getStore() === true,
});

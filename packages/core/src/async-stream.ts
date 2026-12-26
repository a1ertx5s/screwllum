/**
 * Small single-consumer async push stream used by runtimes to emit events live
 * without depending on a framework or an event-loop polling library.
 */
export interface PushStream<T> extends AsyncIterable<T> {
  readonly closed: boolean;
  push(value: T): void;
  close(): void;
}

export function createPushStream<T>(): PushStream<T> {
  const buffered: T[] = [];
  const waiters: Array<(result: IteratorResult<T>) => void> = [];
  let isClosed = false;

  const flush = (): void => {
    while (buffered.length > 0 && waiters.length > 0) {
      const resolve = waiters.shift();
      const value = buffered.shift() as T;
      resolve?.({ value, done: false });
    }
    if (isClosed) {
      while (waiters.length > 0) {
        waiters.shift()?.({ value: undefined as never, done: true });
      }
    }
  };

  return {
    get closed() {
      return isClosed;
    },
    push(value: T) {
      if (isClosed) return;
      buffered.push(value);
      flush();
    },
    close() {
      if (isClosed) return;
      isClosed = true;
      flush();
    },
    [Symbol.asyncIterator](): AsyncIterator<T> {
      return {
        next(): Promise<IteratorResult<T>> {
          if (buffered.length > 0) {
            return Promise.resolve({ value: buffered.shift() as T, done: false });
          }
          if (isClosed) {
            return Promise.resolve({ value: undefined as never, done: true });
          }
          return new Promise((resolve) => waiters.push(resolve));
        },
        return(): Promise<IteratorResult<T>> {
          return Promise.resolve({ value: undefined as never, done: true });
        },
      };
    },
  };
}

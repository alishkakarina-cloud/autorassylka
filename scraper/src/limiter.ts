export function createLimiter(max: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    if (active < max && queue.length) {
      active++;
      queue.shift()!();
    }
  };
  return <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        Promise.resolve().then(fn).then(resolve, reject).finally(() => {
          active--;
          next();
        });
      });
      next();
    });
}

/** Общий лимит одновременных браузерных сессий (debug-эндпоинты и раннер). */
export const browserLimiter = createLimiter(2);

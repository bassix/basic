/** The test moves the clock of a pause; rendering stays real and may take as long as it likes (issue 3033). */
export function holdClock(): void {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'queueMicrotask', 'requestAnimationFrame'] });
}

/** Under the held clock an answer of the fake API waits for a millisecond, and rendering waits for the answer. */
export async function answered<T>(work: Promise<T>): Promise<T> {
  let busy = true;
  const done = work.finally(() => {
    busy = false;
  });

  while (busy) {
    await jest.advanceTimersByTimeAsync(1);
    await new Promise(resolve => setTimeout(resolve));
  }

  return done;
}

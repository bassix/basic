import { type Page, type Route } from '@playwright/test';

import { waitForHydration } from './browser';

/** The parser-blocking safety bootstrap must run before server DOM is available to early interactions. */
export function isEarlyFormBootstrap(url: string): boolean {
  return new URL(url).pathname.endsWith('/early-forms.js');
}

/** Hold application scripts until the visitor has edited the server-rendered fields. No timing assumption. */
export async function visitWithEarlyInput(
  page: Page,
  url: string,
  fill: () => Promise<void>,
): Promise<void> {
  let release = (): void => undefined;
  const ready = new Promise<void>(resolve => {
    release = resolve;
  });
  const pending = new Set<Promise<void>>();
  const errors: unknown[] = [];
  const hold = (route: Route): Promise<void> => {
    const continuation = (async (): Promise<void> => {
      if (!isEarlyFormBootstrap(route.request().url())) await ready;
      await route.continue();
    })();
    // Report callback failures from this helper after cleanup, alongside any navigation/fill failure.
    const completion = continuation.then(
      () => {
        pending.delete(completion);
      },
      error => {
        errors.push(error);
        pending.delete(completion);
      },
    );
    pending.add(completion);
    return completion;
  };
  await page.route('**/*.js', hold);
  try {
    await page.goto(url, { waitUntil: 'commit' });
    await fill();
  } catch (error) {
    errors.unshift(error);
  } finally {
    release();
    // New script requests can arrive while a released callback is still continuing.
    while (pending.size > 0) await Promise.all(pending);
    try {
      await page.unroute('**/*.js', hold);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, 'Early input and script cleanup failed.');
  await waitForHydration(page);
}

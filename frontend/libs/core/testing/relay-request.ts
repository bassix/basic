/** The small part of a Playwright route needed by the production-build API relay. */
export interface RelayRoute<Response> {
  request(): { method(): string; url(): string };
  fetch(options: { url: string; maxRedirects?: number }): Promise<Response>;
  fulfill(options: { response: Response }): Promise<void>;
  fallback(): Promise<void>;
}

export async function relayRequest<Response>(
  route: RelayRoute<Response>,
  backend: string,
  allowTelemetryPost = false,
): Promise<void> {
  const request = route.request();
  const original = new URL(request.url());
  const telemetry =
    allowTelemetryPost &&
    request.method() === 'POST' &&
    /^\/api\/telemetry$/.test(original.pathname) &&
    original.search === '';
  if (request.method() !== 'GET' && !telemetry) {
    await route.fallback();
    return;
  }
  try {
    const response = await route.fetch({
      url: new URL(original.pathname + original.search, backend).href,
      ...(telemetry ? { maxRedirects: 0 } : {}),
    });
    await route.fulfill({ response });
  } catch (error) {
    const cancelled =
      /Route is already handled|Target page, context or browser has been closed|Request context disposed/;
    if (cancelled.test(String(error))) {
      return;
    }
    throw error;
  }
}

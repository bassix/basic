import { type RelayRoute, relayRequest } from './relay-request';

function heldRoute(settle: () => Error | null): {
  route: RelayRoute<object>;
  release: () => void;
  fulfilled: () => boolean;
} {
  let release = (): void => undefined;
  let fulfilled = false;
  const pending = new Promise<void>(resolve => {
    release = resolve;
  });
  return {
    release,
    fulfilled: () => fulfilled,
    route: {
      request: () => ({
        method: () => 'GET',
        url: () => 'http://localhost/api/legal/en/privacy?draft=0',
      }),
      fallback: () => Promise.resolve(),
      fetch: async options => {
        expect(options.url).toBe('http://127.0.0.1:10201/api/legal/en/privacy?draft=0');
        await pending;
        const failure = settle();
        if (failure) throw failure;
        return {};
      },
      fulfill: () => {
        fulfilled = true;
        return Promise.resolve();
      },
    },
  };
}

describe('API relay (#649)', () => {
  it.each([
    'route.fetch: Route is already handled!',
    'route.fetch: Target page, context or browser has been closed',
    'route.fetch: Request context disposed',
  ])('ignores a settled GET: %s', async message => {
    const held = heldRoute(() => new Error(message));
    const relayed = relayRequest(held.route, 'http://127.0.0.1:10201');
    held.release();
    await expect(relayed).resolves.toBeUndefined();
    expect(held.fulfilled()).toBe(false);
  });

  it('keeps genuine backend failures visible', async () => {
    const held = heldRoute(() => new Error('connect ECONNREFUSED'));
    const relayed = relayRequest(held.route, 'http://127.0.0.1:10201');
    held.release();
    await expect(relayed).rejects.toThrow('ECONNREFUSED');
  });

  it('fulfills a released GET', async () => {
    const held = heldRoute(() => null);
    const relayed = relayRequest(held.route, 'http://127.0.0.1:10201');
    held.release();
    await relayed;
    expect(held.fulfilled()).toBe(true);
  });

  it('relays only the opted-in telemetry POST and preserves the real response', async () => {
    const response = { status: 202 };
    const fetch = jest.fn(() => Promise.resolve(response));
    const fulfill = jest.fn(() => Promise.resolve());
    const fallback = jest.fn(() => Promise.resolve());
    await relayRequest(
      {
        request: () => ({
          method: () => 'POST',
          url: () => 'http://localhost:10245/api/telemetry',
        }),
        fetch,
        fulfill,
        fallback,
      },
      'http://127.0.0.1:10201',
      true,
    );
    expect(fetch).toHaveBeenCalledWith({
      url: 'http://127.0.0.1:10201/api/telemetry',
      maxRedirects: 0,
    });
    expect(fulfill).toHaveBeenCalledWith({ response });
    expect(fallback).not.toHaveBeenCalled();
  });

  it.each([
    ['/api/contact', true],
    ['/api/telemetry/other', true],
    ['/api/telemetry?other=1', true],
    ['/api/telemetry', false],
  ])('leaves POST %s to its existing handler (telemetry relay %s)', async (path, telemetry) => {
    const fallback = jest.fn(() => Promise.resolve());
    const fetch = jest.fn(() => Promise.resolve({}));
    await relayRequest(
      {
        request: () => ({ method: () => 'POST', url: () => 'http://localhost' + path }),
        fallback,
        fetch,
        fulfill: jest.fn(() => Promise.resolve()),
      },
      'http://127.0.0.1:10201',
      telemetry,
    );
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});

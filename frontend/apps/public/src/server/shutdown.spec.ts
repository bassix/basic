/** @jest-environment node */
import { Agent, type IncomingMessage, type ServerResponse, createServer, request } from 'node:http';
import { type AddressInfo } from 'node:net';

import { gracefulShutdown } from './shutdown';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

async function listen(handler: Handler) {
  const server = createServer(handler);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));

  return { server, port: (server.address() as AddressInfo).port };
}

function get(port: number, agent?: Agent): Promise<number> {
  return new Promise((resolve, reject) => {
    request({ port, host: '127.0.0.1', agent }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    })
      .on('error', reject)
      .end();
  });
}

describe('gracefulShutdown', () => {
  it('drains an in-flight request, closes the listener and exits 0', async () => {
    let finish: () => void = () => undefined;
    let arrived: () => void = () => undefined;
    const reached = new Promise<void>(resolve => (arrived = resolve));
    const agent = new Agent({ keepAlive: true });
    const { server, port } = await listen((_req, res) => {
      finish = () => res.end('done');
      arrived();
    });
    const exit = new Promise<number>(resolve => {
      const stop = gracefulShutdown(server, {
        exit: resolve,
        log: () => undefined,
        timeoutMs: 2000,
      });
      // a keep-alive client, as Node's default agent is: the connection outlives the response
      const pending = get(port, agent);
      // stop only once the server holds the request, so a slow machine cannot answer a request that never arrived
      // (a stop signal arrives in its own tick, never inside the parser's request event)
      void reached.then(() =>
        setImmediate(() => {
          stop('SIGTERM');
          finish();
        }),
      );
      void pending.then(status => expect(status).toBe(200));
    });

    // far below the 8 s bound: the drained connection is closed, not waited for
    await expect(exit).resolves.toBe(0);
    expect(server.listening).toBe(false);
    agent.destroy();
  });

  it('is not held up by an idle keep-alive connection', async () => {
    const { server, port } = await listen((_req, res) => void res.end('ok'));
    const agent = new Agent({ keepAlive: true });
    expect(await get(port, agent)).toBe(200);
    const exit = new Promise<number>(resolve =>
      gracefulShutdown(server, { exit: resolve, log: () => undefined, timeoutMs: 5000 })('SIGTERM'),
    );

    await expect(exit).resolves.toBe(0);
    agent.destroy();
  });

  it('cuts off an unfinished request after the bound and reports it with exit code 1', async () => {
    let arrived: () => void = () => undefined;
    const reached = new Promise<void>(resolve => (arrived = resolve));
    const { server, port } = await listen(() => arrived());
    const logs: string[] = [];
    let code: (value: number) => void = () => undefined;
    const exit = new Promise<number>(resolve => (code = resolve));
    // the handler is installed at start-up, before any request arrives
    const stop = gracefulShutdown(server, {
      exit: code,
      log: message => logs.push(message),
      timeoutMs: 100,
    });
    const caught = get(port).catch(() => 'cut off');
    // as above: a stop before the request has arrived finds nothing to cut off
    await reached;
    await new Promise(resolve => setImmediate(resolve));
    stop('SIGTERM');

    await expect(exit).resolves.toBe(1);
    await expect(caught).resolves.toBe('cut off');
    expect(logs.join('\n')).toContain('timed out');
  });

  it('does not report an answered keep-alive connection as cut off', async () => {
    const { server, port } = await listen((_req, res) => void res.end('ok'));
    const agent = new Agent({ keepAlive: true });
    expect(await get(port, agent)).toBe(200);
    // an idle connection that a stray hook keeps open past the bound: nothing was in flight
    server.closeIdleConnections = () => undefined;
    const logs: string[] = [];
    const exit = new Promise<number>(resolve =>
      gracefulShutdown(server, {
        exit: resolve,
        log: message => logs.push(message),
        timeoutMs: 100,
      })('SIGTERM'),
    );

    await expect(exit).resolves.toBe(0);
    expect(logs.join('\n')).not.toContain('cut off');
    agent.destroy();
  });

  it('ignores a repeated signal', async () => {
    const { server } = await listen((_req, res) => void res.end());
    const exits: number[] = [];
    let ended: () => void = () => undefined;
    const ending = new Promise<void>(resolve => (ended = resolve));
    const stop = gracefulShutdown(server, {
      exit: code => {
        exits.push(code);
        ended();
      },
      log: () => undefined,
    });
    stop('SIGTERM');
    stop('SIGINT');
    await ending;
    // time for a second exit: a slow machine can miss it here, but never turns the test red
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(exits).toEqual([0]);
  });
});

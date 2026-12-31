import { type Server } from 'node:http';

/**
 * How long in-flight requests may take after a stop signal before the process gives up on them. Kept below Docker's
 * default stop grace period of 10 s, so the bounded exit comes before SIGKILL.
 */
export const SHUTDOWN_TIMEOUT_MS = 8000;

export interface ShutdownHooks {
  readonly exit: (code: number) => void;
  readonly log: (message: string) => void;
  readonly timeoutMs?: number;
}

/**
 * Returns the handler of a stop signal (container SIGTERM, Ctrl-C). The listener closes, idle keep-alive connections
 * are dropped at once and in-flight requests may finish; the process then exits 0. A request still unfinished after
 * the bound is cut off and reported with exit code 1, never as drained. The Node process is PID 1 in the production
 * container, where a signal without a handler is ignored (issue 866).
 */
export function gracefulShutdown(server: Server, hooks: ShutdownHooks): (signal: string) => void {
  let stopping = false;
  let inFlight = 0;

  // A response finished while stopping leaves its keep-alive connection idle, and server.close() waits for it until
  // the bound expires. Such a connection is closed as soon as its response is out; a request that arrives while
  // stopping is told to close the connection after its answer.
  server.on('request', (_req, res) => {
    inFlight += 1;
    res.once('close', () => (inFlight -= 1));
    if (stopping && !res.headersSent) res.setHeader('Connection', 'close');
    res.once('finish', () => {
      if (stopping) setImmediate(() => server.closeIdleConnections());
    });
  });

  return (signal: string): void => {
    if (stopping) return;
    stopping = true;
    hooks.log(`ssr shutdown started (${signal})`);

    const timer = setTimeout(() => {
      // Only connections that are still open but answered everything (keep-alive) are no cut-off request.
      const cutOff = inFlight > 0;
      hooks.log(
        cutOff
          ? 'ssr shutdown timed out: unfinished requests were cut off'
          : 'ssr shutdown: idle keep-alive connections were closed after the bound',
      );
      server.closeAllConnections();
      hooks.exit(cutOff ? 1 : 0);
    }, hooks.timeoutMs ?? SHUTDOWN_TIMEOUT_MS);
    timer.unref();

    server.close(error => {
      clearTimeout(timer);
      if (error) hooks.log('ssr shutdown: the listener was not open');
      hooks.exit(0);
    });
    server.closeIdleConnections();
  };
}

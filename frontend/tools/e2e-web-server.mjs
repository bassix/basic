// The build and the start of a web server that Playwright runs (e2e/playwright.config.ts, #2317). Playwright drops
// the standard output of a web server command, so a build or a server that failed left "Process from
// config.webServer was not able to start. Exit code: 1" and nothing else in the job log. Two files keep what it
// drops: the build writes both streams into one, the server its standard output into the other. When one of them
// ends, its last lines go to standard error, which Playwright prints. The standard error of the server stays where
// it was and reaches the job log at once. A server has no reason to end before Playwright kills it with its whole
// process group, so exit code 0 is reported as well. A good build and a running server stay quiet. The environment
// of the command is never printed.
export const LOG_LINES = 100;

/** The shell command (POSIX, run in `frontend/`) that builds, starts the server and reports whichever of them ended. */
export function buildThenServe(name, build, serve) {
  const log = `tmp/e2e/web-server-${name}`;
  const report = (what, file) =>
    `{ rc=$?; echo "RED web server ${name}: ${what} ended with exit code $rc; the last lines of ${file}:" >&2; ` +
    `tail -n ${LOG_LINES} ${file} >&2; exit $rc; }`;
  return (
    `mkdir -p tmp/e2e && { ( ${build} ) >${log}.log 2>&1 || ${report('the build', `${log}.log`)}; } && ` +
    `{ ( ${serve} ) >${log}-server.log; ${report('the server', `${log}-server.log`)}; }`
  );
}

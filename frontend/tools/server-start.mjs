// Start helper of the SSR smoke tests (issue 2158): waits for the server's ready line, and a server that ends before it
// names its exit code, signal and output, so a red run explains itself.
import { Buffer } from 'node:buffer';

/** The kept output of a server: the last bytes of its standard output and error, in the order they arrived. */
export const KEPT_OUTPUT_BYTES = 8192;

/**
 * The kept bytes as text: decoded as UTF-8 from the first whole character, so a character cut by the bound is left
 * out and the text is never longer than the kept bytes. An invalid byte the server printed becomes U+FFFD; control
 * characters stay as printed (the text goes to a test log, as the server's standard error always did).
 */
function keptText(kept) {
  let start = 0;

  // skip continuation bytes (10xxxxxx) of a character whose first byte fell outside the bound
  while (start < kept.length && start < 3 && (kept[start] & 0xc0) === 0x80) {
    start++;
  }

  return kept.subarray(start).toString('utf8');
}

/**
 * Resolves when `child` prints a line with `listening` on standard output. Its standard error is passed on to this
 * process as before. Rejects when the child cannot start or ends first, with
 * `<name> exited early with code <code>, signal <signal>; output:` and then ` (none)` or a new line and the kept
 * output. The message holds nothing else: never the child's environment, which in a pipeline may hold secrets.
 */
export function waitForReady(child, name) {
  let kept = Buffer.alloc(0);
  const keep = chunk => {
    kept = Buffer.concat([kept, chunk]).subarray(-KEPT_OUTPUT_BYTES);
  };

  child.stdout.on('data', keep);
  child.stderr?.on('data', chunk => {
    process.stderr.write(chunk);
    keep(chunk);
  });

  return new Promise((resolve, reject) => {
    child.once('error', reject);
    // `close` comes after the last output, so the message holds everything the server printed
    child.once('close', (code, signal) => {
      const output = kept.length === 0 ? ' (none)' : `\n${keptText(kept)}`;

      reject(
        new Error(`${name} exited early with code ${code}, signal ${signal}; output:${output}`),
      );
    });
    child.stdout.on('data', chunk => String(chunk).includes('listening') && resolve());
  });
}

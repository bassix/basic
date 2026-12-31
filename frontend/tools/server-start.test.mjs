// The start helper of the SSR smoke tests (issue 2158): a server that ends before it is ready names its exit code,
// signal and output. Each case starts a tiny Node child instead of a real SSR build.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { describe, it } from 'node:test';

import { KEPT_OUTPUT_BYTES, waitForReady } from './server-start.mjs';

/** Starts `node -e <script>` with piped output, as the smoke tests start their server. */
const child = (script, env = {}) =>
  spawn(process.execPath, ['-e', script], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

describe('waitForReady', () => {
  it('resolves when the server prints its ready line', async () => {
    const server = child(
      "console.log('SSR server listening on http://localhost:1'); setInterval(() => {}, 1000);",
    );

    await waitForReady(server, 'SSR server');
    server.kill();
  });

  it('names exit code 0 and an empty output when the server ends at once', async () => {
    await assert.rejects(waitForReady(child(''), 'SSR server'), {
      message: 'SSR server exited early with code 0, signal null; output: (none)',
    });
  });

  it('names the signal that ended the server', async () => {
    await assert.rejects(
      waitForReady(child("process.kill(process.pid, 'SIGTERM')"), 'SSR server'),
      {
        message: 'SSR server exited early with code null, signal SIGTERM; output: (none)',
      },
    );
  });

  it('names exit code 1 and what the server printed on both streams', async () => {
    const script =
      "console.log('starting'); console.error('Cannot find module server.mjs'); process.exitCode = 1;";

    await assert.rejects(waitForReady(child(script), 'SSR server'), error => {
      assert.match(error.message, /^SSR server exited early with code 1, signal null; output:\n/);
      assert.match(error.message, /starting/);
      assert.match(error.message, /Cannot find module server\.mjs/);
      return true;
    });
  });

  it('keeps only the last bytes of a long output and never the environment', async () => {
    const script =
      "process.stdout.write('x'.repeat(20000)); console.log('LAST LINE'); process.exitCode = 1;";

    await assert.rejects(
      waitForReady(child(script, { SMOKE_SECRET: 'canary-2158' }), 'SSR server'),
      error => {
        const output = error.message.slice(error.message.indexOf('output:\n') + 'output:\n'.length);

        assert.ok(
          Buffer.byteLength(output) <= KEPT_OUTPUT_BYTES,
          `kept ${Buffer.byteLength(output)} bytes`,
        );
        assert.match(output, /LAST LINE/);
        assert.doesNotMatch(error.message, /canary-2158|SMOKE_SECRET/);
        return true;
      },
    );
  });

  it('starts the kept output at a whole character when the bound cuts one', async () => {
    // 5,000 two-byte characters and one byte: the last 8,192 bytes begin in the middle of a character
    const script = "process.stdout.write('\u00e4'.repeat(5000) + 'x'); process.exitCode = 1;";

    await assert.rejects(waitForReady(child(script), 'SSR server'), error => {
      const output = error.message.slice(error.message.indexOf('output:\n') + 'output:\n'.length);

      assert.ok(
        Buffer.byteLength(output) <= KEPT_OUTPUT_BYTES,
        `kept ${Buffer.byteLength(output)} bytes`,
      );
      assert.equal(output, `${'\u00e4'.repeat(4095)}x`);
      return true;
    });
  });

  it('passes control characters on as printed and shows an invalid byte as a replacement character', async () => {
    const script =
      'process.stdout.write(Buffer.from([0x61, 0x00, 0x62, 0x1b, 0x5b, 0x33, 0x31, 0x6d, 0x63, 0xff])); process.exitCode = 2;';

    await assert.rejects(waitForReady(child(script), 'SSR server'), {
      message:
        'SSR server exited early with code 2, signal null; output:\na\u0000b\u001b[31mc\ufffd',
    });
  });
});

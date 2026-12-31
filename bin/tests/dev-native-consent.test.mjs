import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const probe = join(root, 'bin/tests/fixtures/native-consent-env.sh');

for (const configured of [undefined, 'https://configured.example']) {
  for (const e2e of [false, true]) {
    it(`selects the consent frame policy only for isolated E2E (e2e=${e2e}, configured=${configured})`, () => {
      const fixture = mkdtempSync(join(tmpdir(), 'native-consent-'));
      try {
        symlinkSync(join(root, 'docker'), join(fixture, 'docker'));
        const output = execFileSync('bash', [probe, root, fixture, e2e ? '1' : '0'], {
          encoding: 'utf8',
          env: {
            PATH: process.env.PATH,
            ...(configured === undefined ? {} : { CSP_FRAME_SRC: configured }),
          },
        });
        assert.equal(output.trim(), e2e ? 'https://player.vimeo.com' : (configured ?? 'unset'));
      } finally {
        rmSync(fixture, { recursive: true, force: true });
      }
    });
  }
}

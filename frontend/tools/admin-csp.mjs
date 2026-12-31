import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const SCRIPT = fileURLToPath(
  new URL('../../docker/nginx/entrypoint-public-csp.sh', import.meta.url),
);

// The admin content security policy exactly as the container generates it at start (the script that writes
// /tmp/admin-csp.inc), with $request_id still in it: no second copy of the policy for the native e2e server.
// frame-src follows CSP_FRAME_SRC like the container, 'none' without it.
export function adminPolicy(env = process.env) {
  const dir = mkdtempSync(join(tmpdir(), 'admin-csp-'));
  try {
    execFileSync('sh', [SCRIPT], {
      env: {
        PATH: env.PATH,
        CSP_FRAME_SRC: env.CSP_FRAME_SRC ?? '',
        CSP_PUBLIC_INC: join(dir, 'public.inc'),
        CSP_ADMIN_INC: join(dir, 'admin.inc'),
      },
    });
    const policy = /add_header Content-Security-Policy "([^"]+)"/.exec(
      readFileSync(join(dir, 'admin.inc'), 'utf8'),
    )?.[1];
    if (policy === undefined)
      throw new Error('no Content-Security-Policy in the generated admin CSP include');
    return policy;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

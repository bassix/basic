// Starts the built SSR server of the public app (`yarn serve:ssr:public`). Only the keys the server needs
// are taken from the repository's `.env` (or `.env.dist` as fallback) and only when the environment does
// not set them already, so secrets of the Compose environment never reach the Node process:
// NG_ALLOWED_HOSTS (allowed Host headers, others get 400), SSR_PORT (default 10240) and SSR_API_BASE_URL
// (the backend for the server's own API requests; without it they fail at once and the pages show their
// fallback). Compose sets all three itself and bypasses this launcher.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..');
const KEYS = [
  'NG_ALLOWED_HOSTS',
  'SSR_PORT',
  'SSR_API_BASE_URL',
  'SSR_MEDIA_BASE_URL',
  'CSP_FRAME_SRC',
];
const env = { ...process.env };

function readKeys(file) {
  const values = {};

  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());

    if (match && KEYS.includes(match[1]) && match[2] !== '') {
      values[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
    }
  }

  return values;
}

for (const name of ['.env.dist', '.env']) {
  const file = join(frontend, '..', name);

  if (existsSync(file)) {
    for (const [key, value] of Object.entries(readKeys(file))) {
      env[key] = process.env[key] ?? value;
    }
  }
}

const child = spawn(process.execPath, [join(frontend, 'dist/public/server/server.mjs')], {
  env,
  stdio: 'inherit',
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}

child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));

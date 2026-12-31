import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

// Keep quota detection in the shell helper, including for direct Jest and Playwright invocations.
export function cpuWorkers(frontendDirectory, defaultWorkers) {
  // The caller supplies its config directory: Playwright also loads this module as CommonJS.
  const helper = resolve(frontendDirectory, '../bin/lib/cpu-count.sh');
  const count = execFileSync('bash', [helper, '--cap', String(defaultWorkers ?? '')], {
    encoding: 'utf8',
  }).trim();
  return count ? Number(count) : undefined;
}

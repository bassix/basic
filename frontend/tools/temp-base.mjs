// Base directory for the temporary folders of the tooling tests (#1895). The process's temporary directory
// is the right place, unless it lies inside the repository (a sandbox with TMPDIR set to the working copy):
// fixtures would then appear in the tracked tree while the tests run and stay there if the process is
// killed. In that case the base is frontend/tmp/tools-test, which `.gitignore` ignores. Usage:
// mkdtempSync(join(tempBase(), 'prefix-')).
import { mkdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function tempBase() {
  const base = realpathSync(tmpdir());
  const root = realpathSync(repository);

  if (base !== root && !base.startsWith(root + sep)) {
    return base;
  }

  const ignored = join(root, 'frontend', 'tmp', 'tools-test');

  mkdirSync(ignored, { recursive: true });

  return ignored;
}

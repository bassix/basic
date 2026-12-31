import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const inventory = 'docs/third-party-dependencies.md';
export const command = 'node bin/check/license-inventory.mjs --write';

// Return the same package set for generation and verification, retaining each locked release.
export function readLocks(root) {
  const read = file => readFileSync(join(root, file), 'utf8');
  const composer = JSON.parse(read('backend/composer.lock'));
  const locked = new Map();
  for (const pkg of [...composer.packages, ...composer['packages-dev']]) {
    if (
      !/^[\w.-]+\/[\w.-]+$/.test(pkg.name) ||
      pkg.name.split('/').some(part => part.startsWith('.'))
    ) {
      throw new Error('Invalid Composer package name');
    }
    locked.set('Composer ' + pkg.name, [{ ...pkg, ecosystem: 'Composer' }]);
  }

  // Yarn records one resolution per entry. Built-in patches refer to the same upstream release.
  for (const block of read('frontend/yarn.lock').split(/\n(?= {2}resolution:)/)) {
    if (!block.startsWith('  resolution:')) continue;
    const line = block.split('\n', 1)[0].trimEnd();
    if (/^ {2}resolution: "[^"]+@workspace:/.test(line)) continue;
    const match = /^ {2}resolution: "((?:@[\w.-]+\/)?[\w.-]+)@(npm|patch):([^"]+)"$/.exec(line);
    if (!match) throw new Error('Unsupported Yarn resolution in frontend/yarn.lock');
    const [, name, protocol, reference] = match;
    const version = protocol === 'npm' ? reference : /::version=([^&]+)/.exec(reference)?.[1];
    if (!version || !/^[\w.+-]+$/.test(version))
      throw new Error('Invalid Yarn version for ' + name);
    const key = 'npm ' + name;
    const releases = locked.get(key) ?? [];
    if (!releases.some(pkg => pkg.version === version)) {
      releases.push({ name, version, platform: /^ {2}conditions:/m.test(block) });
    }
    locked.set(key, releases);
  }
  return locked;
}

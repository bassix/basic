import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { command, inventory, readLocks } from './license-locks.mjs';

const write = process.argv[2] === '--write';
const root = write ? process.cwd() : process.argv[2];
const locked = readLocks(root);
const path = join(root, inventory);

function verify(document) {
  const listed = new Set();
  for (const line of document.split('\n')) {
    if (!/^\| (Composer|npm) \|/.test(line)) continue;
    const [, ecosystem, name, licence, attribution] = line.split('|').map(field => field.trim());
    const key = `${ecosystem} ${name}`;
    if (
      !licence ||
      !attribution ||
      attribution === `${name} contributors` ||
      listed.has(key) ||
      !locked.has(key)
    ) {
      throw new Error(`${inventory}: incomplete, duplicate or unlocked entry for ${key}`);
    }
    listed.add(key);
  }
  for (const key of locked.keys()) {
    if (!listed.has(key)) {
      console.error(`${inventory}: missing ${key}. Run ${command}`);
      process.exitCode = 1;
    }
  }
}

if (write) {
  if (!lstatSync(join(root, 'docs')).isDirectory())
    throw new Error('Expected a local docs directory');
  const { render } = await import('./license-report.mjs');
  const document = render(root, locked);
  verify(document);
  if (!process.exitCode) {
    const temporary = path + '.tmp';
    writeFileSync(temporary, document, { flag: 'wx' });
    renameSync(temporary, path);
  }
} else {
  if (!existsSync(path)) throw new Error(`${inventory} is missing. Run ${command}`);
  verify(readFileSync(path, 'utf8'));
}

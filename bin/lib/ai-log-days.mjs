// Emit the same JSON lines for both reports. Keep the report filters out of the store.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const parser = fileURLToPath(new URL('./ai-log-entry.awk', import.meta.url));
const version = '1';
const digest = value => createHash('sha256').update(value).digest('hex');

function yesterday(epoch) {
  const date = new Date(Number(epoch) * 1000);
  date.setDate(date.getDate() - 1);
  const two = n => String(n).padStart(2, '0');
  return String(date.getFullYear()) + two(date.getMonth() + 1) + two(date.getDate());
}

function trustedDirectory(info) {
  return info.isDirectory() && info.uid === process.geteuid() && !(info.mode & 0o022);
}

function cacheDirectory(base) {
  try {
    // Pin the root for all relative cache operations. Log and parser paths are absolute.
    const root = lstatSync(base);
    if (!trustedDirectory(root)) return null;
    process.chdir(base);
    const current = lstatSync('.');
    if (current.dev !== root.dev || current.ino !== root.ino) return null;
    let path = '.';
    for (const part of ['.cache', 'ai-log-stats']) {
      path = join(path, part);
      mkdirSync(path, { recursive: true, mode: 0o700 });
      if (!trustedDirectory(lstatSync(path))) return null;
    }
    return path;
  } catch {
    return null;
  }
}

function validRow(line, day) {
  const row = JSON.parse(line);
  const keys = [
    'file',
    'stamp',
    'sender',
    'recipient',
    'session',
    'issue',
    'event',
    'role',
    'verdict',
    'round',
  ];
  if (Object.keys(row).length !== keys.length + 1) return false;
  if (!keys.every(k => typeof row[k] === 'string' && /^[a-zA-Z0-9._:-]*$/.test(row[k])))
    return false;
  if (!row.stamp.startsWith(day) || !/^\d{8}-\d{6}$/.test(row.stamp)) return false;
  if (!row.file.startsWith(row.stamp + '-')) return false;
  if (row.tok === null) return true;
  return (
    Object.keys(row.tok).length === 5 &&
    ['input', 'output', 'cache_read', 'cache_creation', 'total'].every(k => {
      const n = row.tok[k];
      return n === null || (Number.isInteger(n) && n >= 0);
    })
  );
}

function cached(path, signature, day) {
  try {
    if (!lstatSync(path).isFile()) return null;
    const data = readFileSync(path, 'utf8');
    const end = data.indexOf('\n');
    const body = data.slice(end + 1);
    if (data.slice(0, end) !== header(signature, body)) return null;
    if (
      body &&
      (!body.endsWith('\n') ||
        !body
          .trimEnd()
          .split('\n')
          .every(line => validRow(line, day)))
    ) {
      return null;
    }
    return body;
  } catch {
    return null;
  }
}

function header(signature, body) {
  return [version, signature, digest(body)].join(' ');
}

function publish(path, signature, body) {
  const temp = path + '.' + randomUUID();
  try {
    writeFileSync(temp, header(signature, body) + '\n' + body, { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  } catch {
    // A read-only or full store must not prevent a report from the log.
    try {
      unlinkSync(temp);
    } catch {
      // The temporary file may never have been created.
    }
  }
}

function parse(folder, names) {
  let body = '';
  // Bound argv even on systems with a small argument limit.
  for (let i = 0; i < names.length; i += 256) {
    const args = names.slice(i, i + 256).map(name => './' + name);
    const result = spawnSync('awk', ['-f', parser, ...args], {
      cwd: folder,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.status !== 0) throw new Error('Cannot read log headers');
    body += result.stdout;
  }
  return body;
}

function entries(files, prefix) {
  return files
    .filter(f => f.isFile() && f.name.startsWith(prefix) && /^[0-9][^\n]*-[^\n]*\.md$/.test(f.name))
    .map(f => f.name);
}

// Match journal_list: no links below the log root, exact date path, day copy wins by name.
function* days(root, files, parts = []) {
  const pattern = parts.length === 0 ? /^\d{4}$/ : /^\d{2}$/;
  for (const file of files) {
    if (!file.isDirectory() || !pattern.test(file.name)) continue;
    const next = [...parts, file.name];
    const folder = join(root, file.name);
    if (next.length === 3) yield { day: next.join(''), folder };
    else yield* days(folder, readdirSync(folder, { withFileTypes: true }), next);
  }
}

function stamp(folder) {
  const info = lstatSync(folder, { bigint: true });
  if (!info.isDirectory()) throw new Error('Invalid day folder');
  return String(info.mtimeNs);
}

// Overlap directory reads on slow mounts. Dirents provide counts without opening old entries.
async function listDay({ day, folder }) {
  const before = stamp(folder);
  const files = await readdir(folder, { withFileTypes: true });
  const names = entries(files, day + '-').sort();
  return { day, folder, before, names };
}

async function report(log, base, epoch, fresh) {
  const root = realpathSync(log);
  const cache = cacheDirectory(base);
  const cutoff = yesterday(epoch);
  const files = readdirSync(root, { withFileTypes: true });
  const loose = new Set(entries(files, ''));
  const source = digest(JSON.stringify([root, digest(readFileSync(parser))]));
  const listings = await Promise.all([...days(root, files)].map(listDay));
  for (const { day, folder, before, names } of listings) {
    for (const name of names) loose.delete(name);
    if (!cache || day >= cutoff) {
      process.stdout.write(parse(folder, names));
      continue;
    }
    const path = join(cache, day + '.cache');
    const signature = digest(JSON.stringify([source, day, before, names.length, names]));
    let body = fresh === '1' ? null : cached(path, signature, day);
    if (body === null) {
      body = parse(folder, names);
      if (before === stamp(folder)) publish(path, signature, body);
    }
    process.stdout.write(body);
  }
  process.stdout.write(parse(root, [...loose]));
}

try {
  await report(...process.argv.slice(2));
} catch {
  process.exitCode = 1;
}

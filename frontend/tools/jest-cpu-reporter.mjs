import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

// Resolve both private and host cgroup namespaces, as the worker-count helper does.
export function cgroupDirectories(read = readFileSync, root = '/sys/fs/cgroup') {
  const directories = [root];
  try {
    const path = read('/proc/self/cgroup', 'utf8').match(/^0::(\/.*)$/m)?.[1];
    if (path && path !== '/' && !path.split('/').includes('..')) directories.push(join(root, path));
  } catch {
    // Developer machines need not expose cgroup v2.
  }
  return [...new Set(directories)];
}

export function cgroupLines(files, read = readFileSync, directories = cgroupDirectories(read)) {
  const lines = [];
  for (const directory of directories) {
    for (const file of files) {
      try {
        const content = read(join(directory, file), 'utf8').trim();
        const values =
          file === 'cpu.stat'
            ? content
                .split('\n')
                .filter(line => /^(nr_throttled|throttled_usec) /.test(line))
                .join(', ')
            : content.replaceAll('\n', ', ');
        if (values) lines.push(`Jest ${file}: ${values} (${directory})`);
      } catch {
        // Missing cgroup files are intentionally silent.
      }
    }
  }
  return lines;
}

export default class CpuReporter {
  constructor(globalConfig) {
    this.config = globalConfig;
  }

  onRunStart() {
    // A private per-run directory carries worker measurements without console noise or cached artifacts.
    this.previousDirectory = process.env['JEST_CPU_MEASUREMENTS'];
    this.directory = mkdtempSync(join(tmpdir(), 'jest-cpu-'));
    process.env['JEST_CPU_MEASUREMENTS'] = this.directory;
    if (!process.env['CI']) return;
    process.stderr.write(`Jest workers: ${this.config.maxWorkers}\n`);
    for (const line of cgroupLines(['cpu.max'])) process.stderr.write(`${line}\n`);
  }

  onRunComplete() {
    try {
      const measurements = readdirSync(this.directory).map(file =>
        JSON.parse(readFileSync(join(this.directory, file), 'utf8')),
      );
      const largest = measurements.reduce(
        (max, item) => (!max || item.cpuMs > max.cpuMs ? item : max),
        null,
      );
      const shard = this.config.shard
        ? ` ${this.config.shard.shardIndex}/${this.config.shard.shardCount}`
        : '';
      process.stderr.write(
        largest
          ? `Jest largest case CPU${shard}: ${largest.cpuMs.toFixed(1)} ms; ${JSON.stringify(largest.name)} (${relative(this.config.rootDir, largest.testPath)})\n`
          : `Jest largest case CPU${shard}: not measured (no case completed)\n`,
      );
      if (process.env['CI']) {
        for (const line of cgroupLines(['cpu.stat', 'memory.events']))
          process.stderr.write(`${line}\n`);
      }
    } finally {
      rmSync(this.directory, { recursive: true, force: true });
      if (this.previousDirectory === undefined) delete process.env['JEST_CPU_MEASUREMENTS'];
      else process.env['JEST_CPU_MEASUREMENTS'] = this.previousDirectory;
    }
  }
}

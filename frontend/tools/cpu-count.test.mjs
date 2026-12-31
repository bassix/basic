import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { it } from 'node:test';
import { URL } from 'node:url';

it('direct Jest and Playwright configs cap workers and retain unlimited defaults', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cpu-config-'));
  try {
    const proc = join(directory, 'proc-cgroup');
    writeFileSync(proc, '');
    writeFileSync(join(directory, 'getconf'), '#!/bin/sh\necho 12\n', { mode: 0o755 });
    const script = `
      import assert from 'node:assert/strict';
      import { fileURLToPath } from 'node:url';
      globalThis.__dirname = fileURLToPath(new URL('./e2e/', import.meta.url));
      const { default: jest } = await import('./jest.config.mjs');
      const { default: playwright } = await import('./e2e/playwright.config.ts');
      if (jest.maxWorkers === undefined) assert.equal(Object.hasOwn(jest, 'maxWorkers'), false);
      console.log(JSON.stringify([jest.maxWorkers ?? null, playwright.workers ?? null]));
    `;
    for (const [quota, ci, expected] of [
      ['100000 100000', '1', [1, 1]],
      ['200000 100000', '1', [2, 2]],
      ['800000 100000', '1', [4, 2]],
      ['max 100000', '1', [4, 2]],
      ['max 100000', '', [null, null]],
    ]) {
      writeFileSync(join(directory, 'cpu.max'), quota);
      const result = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: new URL('..', import.meta.url),
        env: {
          ...process.env,
          CI: ci,
          CPU_CGROUP_ROOT: directory,
          CPU_PROC_CGROUP: proc,
          PATH: `${directory}:${process.env.PATH}`,
        },
        encoding: 'utf8',
      });
      assert.deepEqual(JSON.parse(result), expected, `${quota}, CI=${ci}`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it('Docker build and development scripts find the provisioned helper and cap Angular pools', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cpu-docker-'));
  const repository = new URL('../../', import.meta.url);
  const { scripts } = JSON.parse(
    readFileSync(new URL('frontend/package.json', repository), 'utf8'),
  );
  try {
    const stubs = join(directory, 'stubs');
    mkdirSync(stubs);
    for (const [name, body] of [
      ['getconf', 'echo 12'],
      ['yarn', 'exit 0'],
      ['node', 'exit 0'],
      ['ng', 'printf "%s|%s|%s\\n" "$NG_BUILD_MAX_WORKERS" "$GOMAXPROCS" "$*"'],
    ]) {
      writeFileSync(join(stubs, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    }
    writeFileSync(join(directory, 'cpu.max'), '200000 100000\n');
    writeFileSync(join(directory, 'proc-cgroup'), '');
    for (const [file, stage, frontendPath, commands] of [
      ['docker/node/Dockerfile', 'build', '/app/frontend', [['build:public', 'build public']]],
      [
        'docker/php/Dockerfile',
        'frontend-build',
        '/app/frontend',
        [['build:admin', 'build admin']],
      ],
      [
        'docker/node/Dockerfile',
        'dev',
        '/app',
        [
          ['ng', ''],
          ['start:public', 'serve public'],
          ['start:admin', 'serve admin'],
        ],
      ],
    ]) {
      const dockerfile = readFileSync(new URL(file, repository), 'utf8');
      const body = dockerfile
        .split(/^FROM /m)
        .find(part => part.split('\n')[0].endsWith(` AS ${stage}`));
      assert.ok(body, `${file} stage ${stage} exists`);
      assert.match(body, /apk add --no-cache bash\b/, `${stage} provisions Bash`);
      const helperCopy = body.match(/^COPY bin\/lib\/cpu-count.sh (\/\S+)$/m);
      assert.ok(helperCopy, `${stage} provisions the CPU helper`);
      const image = join(directory, stage);
      const helper = join(image, helperCopy[1]);
      const cwd = join(image, frontendPath);
      mkdirSync(dirname(helper), { recursive: true });
      mkdirSync(cwd, { recursive: true });
      copyFileSync(new URL('bin/lib/cpu-count.sh', repository), helper);
      for (const [script, args] of commands) {
        const result = execFileSync('/bin/bash', ['-c', scripts[script]], {
          cwd,
          env: {
            ...process.env,
            PATH: `${stubs}:${process.env.PATH}`,
            CPU_CGROUP_ROOT: directory,
            CPU_PROC_CGROUP: join(directory, 'proc-cgroup'),
            NG_BUILD_MAX_WORKERS: '8',
            GOMAXPROCS: '8',
          },
          encoding: 'utf8',
        });
        assert.equal(
          result.trim(),
          `2|2|${args}`,
          `${stage} ${script} reaches Angular with the quota`,
        );
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

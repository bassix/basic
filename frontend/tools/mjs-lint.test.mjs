import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { ESLint } from 'eslint';

import { tempBase } from './temp-base.mjs';

const frontend = fileURLToPath(new URL('../', import.meta.url));
const eslint = new ESLint({ cwd: frontend });

test('root configuration and nested tools enforce strict equality and quiet stdout', async () => {
  const source = 'if (process.argv.length == 2) console.log(1);';
  for (const filePath of ['probe.mjs', 'tools/nested/probe.mjs']) {
    const [result] = await eslint.lintText(source, { filePath });
    assert.deepEqual(
      result.messages.map(message => message.ruleId),
      ['eqeqeq', 'no-console'],
      filePath,
    );
  }
});

test('the reporting command can print its check result on stdout', async () => {
  const [result] = await eslint.lintText('console.log(1);', {
    filePath: 'tools/e2e-report-check.mjs',
  });
  assert.deepEqual(result.messages, []);
});

test('the copied kit checks Node tools and fixes formatting offline', async t => {
  const cwd = mkdtempSync(join(tempBase(), 'mjs-kit-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  cpSync(join(frontend, '../docs/code-style/mjs-kit'), cwd, { recursive: true });
  symlinkSync(join(frontend, 'node_modules'), join(cwd, 'node_modules'), 'dir');

  function run(script, expected = 0) {
    const result = spawnSync('npm', ['--offline', 'run', script], { cwd, encoding: 'utf8' });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, expected, output);
    return output;
  }

  const source = `export const url = new URL(process.argv[2]);
export const params = new URLSearchParams(url.search);
export const bytes = Buffer.from(url.href);
export const signal = AbortSignal.any([new AbortController().signal]);
clearTimeout(setTimeout(() => console.warn('timeout'), 100));
`;
  const [result] = await eslint.lintText(source, { filePath: 'tools/probe.mjs' });
  assert.deepEqual(result.messages, []);
  writeFileSync(join(cwd, 'clean.mjs'), source);
  run('check');

  const bad = join(cwd, 'bad.mjs');
  writeFileSync(bad, 'export const value=1');
  assert.match(run('check', 1), /bad\.mjs/);
  run('format');
  assert.equal(readFileSync(bad, 'utf8'), 'export const value = 1;\n');

  mkdirSync(join(cwd, 'bin'));
  const report = "console.log('report');\n";
  writeFileSync(join(cwd, 'bin/report.mjs'), report);
  run('check');
  writeFileSync(join(cwd, 'library.mjs'), report);
  assert.match(run('check', 1), /no-console/);
});

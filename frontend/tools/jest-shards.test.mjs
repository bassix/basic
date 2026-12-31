import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, URL } from 'node:url';

import { load } from 'js-yaml';

const { jobs } = load(
  readFileSync(new URL('../../.gitea/workflows/ci.yml', import.meta.url), 'utf8'),
);

function combinedResults(workflow) {
  const edges = [];
  for (const [id, job] of Object.entries(workflow)) {
    for (const part of [job.needs ?? []].flat()) {
      const matrix = workflow[part].strategy?.matrix;
      if (!matrix) continue;
      // Only a fixed, single value per axis proves that a result belongs to one job.
      const single = Object.entries(matrix).every(
        ([axis, values]) => axis !== 'include' && Array.isArray(values) && values.length === 1,
      );
      if (!single) edges.push([id, part]);
    }
  }
  return edges;
}

test('no test aggregate depends on the combined result of a matrix', () => {
  assert.deepEqual(combinedResults(jobs), []);
  assert.deepEqual(
    combinedResults({
      extra: { strategy: { matrix: { part: [1, 2] } } },
      result: { needs: 'extra', if: "needs.extra.result == 'success'" },
    }),
    [['result', 'extra']],
  );
});

test('CI Jest shards cover the complete discovered suite exactly once', context => {
  const shardJobs = jobs['frontend-test'].needs.filter(id => id.startsWith('frontend-test-shard'));
  const total = shardJobs.length;
  assert.equal(total, 4);
  const indices = shardJobs.map(id => {
    const job = jobs[id];
    assert.equal(job.env.FRONTEND_TEST_SHARD, `\${{ matrix.shard }}/${total}`);
    assert.equal(job.strategy.matrix.shard.length, 1);
    return job.strategy.matrix.shard[0];
  });
  assert.deepEqual(
    indices,
    Array.from({ length: total }, (_, index) => index + 1),
  );

  const list = (args = []) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          'node_modules/jest/bin/jest.js',
          '--listTests',
          '--json',
          '--runInBand',
          '--no-cache',
          ...args,
        ],
        { cwd: new URL('../', import.meta.url), encoding: 'utf8' },
      ),
    );
  // Invalid, non-project metadata must never enter HasteMap, even while other tool fixtures disappear.
  const temporary = new URL('../tmp/tools-test/', import.meta.url);
  mkdirSync(temporary, { recursive: true });
  const fixture = mkdtempSync(join(fileURLToPath(temporary), 'jest-metadata-'));
  writeFileSync(join(fixture, 'package.json'), '{invalid temporary package metadata');
  context.after(() => rmSync(fixture, { recursive: true, force: true }));
  const full = list().sort();
  assert.ok(full.length > 0, 'Jest discovers tests');
  const shards = indices.map(index => list([`--shard=${index}/${total}`]));
  for (const [index, shard] of shards.entries()) {
    assert.ok(shard.length > 0, `shard ${index + 1} has tests`);
  }
  const union = shards.flat();
  assert.equal(new Set(union).size, union.length, 'no suite appears in two shards');
  assert.deepEqual(union.sort(), full, 'no suite is missing or added');
  context.diagnostic(
    `${full.length} suites; shard sizes: ${shards.map(shard => shard.length).join(', ')}`,
  );
});

import assert from 'node:assert/strict';
import { dirname, join, relative } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { adminMutationCalls, unhandledAdminMutations } from './admin-mutation-audit.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function fixture(source) {
  const files = {
    '/frontend/libs/core/api/api-client.ts': `export class ApiClient {
      post<T>(path: string, value: T): T { return value; }
      get<T>(path: string, value: T): T { return value; }
    }`,
    '/frontend/libs/core/api/admin/records.ts': `import { ApiClient } from '../api-client';
      export abstract class Records { abstract save(value: number): number; }
      export class HttpRecords extends Records {
        private api = new ApiClient();
        save(value: number) { return this.write(value); }
        private write(value: number) { return this.api.post('/records', value); }
        remove(value: number) { return this.api.post('/remove', value); }
        read() { return this.api.get('/records', 1); }
      }`,
    '/frontend/libs/core/features/admin-layout/admin-save-recovery/admin-save-failure.ts':
      'export function adminMutation<T>(request: T, policy: unknown): T { return request; }',
    '/frontend/libs/core/features/admin-example/example.ts': `
      import { Records, HttpRecords } from '../../api/admin/records';
      import { ApiClient } from '../../api/api-client';
      import { adminMutation as attempt } from '../admin-layout/admin-save-recovery/admin-save-failure';
      declare const records: Records;
      declare const concrete: HttpRecords;
      declare const policy: { failure: unknown; retry(): void };
      ${source}`,
  };
  const options = { noLib: true, noResolve: false, target: ts.ScriptTarget.ESNext };
  const host = ts.createCompilerHost(options);
  host.fileExists = name => Object.hasOwn(files, name);
  host.directoryExists = () => true;
  host.readFile = name => files[name];
  host.getSourceFile = name =>
    files[name] === undefined
      ? undefined
      : ts.createSourceFile(name, files[name], options.target, true);
  return ts.createProgram(Object.keys(files), options, host);
}

it('finds abstract, aliased, computed, extracted and direct client mutations without flagging reads', () => {
  const program = fixture(`records.save(1); concrete['remove'](2);
    const write = concrete.save; write(3); new ApiClient().post('/records', 4); concrete.read();`);
  assert.equal(adminMutationCalls(program).length, 4);
  assert.equal(unhandledAdminMutations(program).length, 4);
});

it('requires the real helper around each request, including requests consumed by a generic catch', () => {
  for (const source of [
    'try { records.save(1); } catch { attempt(concrete.read(), policy); }',
    'function adminMutation(request: number) { return request; } adminMutation(records.save(1));',
    'attempt(() => records.save(1), policy);',
    'attempt(records.save(1));',
    "attempt(records.save(1), 'outcome');",
    "declare const flag: boolean; attempt(records.save(1), flag ? 'outcome' : policy);",
  ])
    assert.equal(unhandledAdminMutations(fixture(source)).length, 1, source);
  assert.equal(
    unhandledAdminMutations(
      fixture(`attempt(records.save(1), policy);
    attempt(concrete.remove(2), 'outcome'); concrete.read();`),
    ).length,
    0,
  );
});

it('routes every admin API mutation through the shared helper in the shipped feature tree', () => {
  const config = ts.readConfigFile(join(root, 'tsconfig.spec.json'), ts.sys.readFile);
  assert.equal(config.error, undefined);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  assert.deepEqual(parsed.errors, []);
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  assert.deepEqual(
    unhandledAdminMutations(program).map(node => {
      const file = node.getSourceFile();
      return `${relative(root, file.fileName)}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    }),
    [],
  );
});

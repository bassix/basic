/** @jest-environment node */
import { build } from 'esbuild';

describe('SSR entry bundle', () => {
  it('keeps the listener in the executable entry and leaves project routes to Angular', async () => {
    const result = await build({
      stdin: {
        contents: "export * from './apps/public/src/server.ts';",
        resolveDir: process.cwd(),
      },
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'node',
      outdir: 'tmp/entry-bundle',
      entryNames: 'server',
      write: false,
      metafile: true,
      external: ['@angular/*', '@jsverse/*', 'rxjs', 'rxjs/*', 'express', 'highlight.js/*'],
    });
    expect(Object.keys(result.metafile.inputs)).not.toContain('libs/project/pages/routes.ts');
    const entry = result.outputFiles.find(file => file.path.endsWith('/server.js'));
    expect(entry?.text).toContain('SSR server listening');
    expect(entry?.text).toContain('isMainModule(import.meta.url)');
  });
});

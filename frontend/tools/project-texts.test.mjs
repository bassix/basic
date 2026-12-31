// The texts of a language the project offers without a catalogue of its own (issue 2855), through the real bundler:
// only there a missing file and a file that cannot be loaded (issue 2807) fail in different ways. Builds the loader of
// the website over a small project with German texts only.
import assert from 'node:assert/strict';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { after, before, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'esbuild';

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOADER = 'apps/public/src/app/i18n/translation-loader.ts';
const GERMAN = {
  shell: { contact: 'Schreiben Sie uns' },
  contact: { page: { title: 'Ihr Anliegen' } },
  workshop: { title: 'Unsere Werkstatt' },
};
const core = (lang, file = `libs/core/i18n/${lang}/core.json`) =>
  JSON.parse(readFileSync(join(frontend, file), 'utf8'));
let root;

/** Bundles the loader into a directory of its own and returns that directory. */
async function bundle(name) {
  const outdir = join(root, name);

  await build({
    entryPoints: [join(root, 'entry.ts')],
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'node',
    outdir,
    outExtension: { '.js': '.mjs' },
    external: ['@angular/*'],
    logLevel: 'error',
  });

  return outdir;
}

const loaderIn = async outdir => {
  const { BundledTranslationLoader } = await import(pathToFileURL(join(outdir, 'entry.mjs')).href);

  return new BundledTranslationLoader();
};

before(() => {
  mkdirSync(join(frontend, 'tmp'), { recursive: true });
  // inside the workspace, so that the bundle finds the packages
  root = mkdtempSync(join(frontend, 'tmp', 'project-texts-'));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const ts = createRequire(import.meta.url)('typescript');
  const { paths } = ts.readConfigFile(join(frontend, 'tsconfig.json'), ts.sys.readFile).config
    .compilerOptions;

  cpSync(join(frontend, LOADER), join(root, LOADER), { recursive: true });
  write('libs/project/i18n/de/pages.json', JSON.stringify(GERMAN));
  write('site.ts', "export const SITE_LOCALES = ['de', 'en'];");
  write(
    'entry.ts',
    `import { defineLocales } from '@basic/i18n';
export { BundledTranslationLoader } from './${LOADER.replace('.ts', '')}';
defineLocales({ locales: ['de', 'en'], defaultLocale: 'de' });`,
  );
  write(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        experimentalDecorators: true,
        paths: {
          '@project/site': [join(root, 'site.ts')],
          ...Object.fromEntries(
            ['@basic/contexts/contact/texts', '@basic/i18n', '@basic/i18n/*'].map(alias => [
              alias,
              paths[alias].map(target => join(frontend, target)),
            ]),
          ),
        },
      },
    }),
  );
});

after(() => rmSync(root, { recursive: true, force: true }));

it('shows a language without project texts in the texts of the core', async () => {
  const loader = await loaderIn(await bundle('missing'));
  const english = await loader.getTranslation('en');

  assert.deepEqual(english.nav, core('en').nav);
  // the project replaced these two in German only: the English page shows the English core text
  assert.equal(english.shell.contact, core('en').shell.contact);
  assert.equal(
    english.contact.page.title,
    core('en', 'libs/core/contexts/contact/i18n/en/contact.json').page.title,
  );
  // a text only the project has stands in from its default language
  assert.equal(english.workshop.title, GERMAN.workshop.title);
});

it('keeps the project texts of a language over the core', async () => {
  const german = await (await loaderIn(await bundle('own'))).getTranslation('de');

  assert.equal(german.shell.contact, 'Schreiben Sie uns');
  assert.equal(german.shell.home, core('de').shell.home);
});

it('fails when the project texts exist and cannot be loaded', async () => {
  const outdir = await bundle('broken');
  const chunk = readdirSync(outdir).find(
    file =>
      file.startsWith('pages-') &&
      readFileSync(join(outdir, file), 'utf8').includes(GERMAN.workshop.title),
  );

  rmSync(join(outdir, chunk));
  const loader = await loaderIn(outdir);

  await assert.rejects(loader.getTranslation('de'), { code: 'ERR_MODULE_NOT_FOUND' });
  // the stand-in for a language without project texts is such a file as well
  await assert.rejects(loader.getTranslation('en'), { code: 'ERR_MODULE_NOT_FOUND' });
});

// License allowlist of the production dependencies (plan/10-foundation/14-pipeline.md R-14-18): walks the dependency
// tree of package.json (`dependencies`, transitively) in node_modules and fails on any license outside the allowlist,
// on a required dependency that is not installed, on committed font files (assets/fonts) without a license file next to
// them, and when nothing was checked. A second walk covers the test/build tree (`devDependencies`, transitively): a
// license outside the allowlist there needs a reviewed entry in DEV_EXCEPTIONS (tools/license-lib.mjs). Run:
// `yarn license:check`.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collect, devRejected, fontsWithoutLicense, rejected } from './license-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { seen, unresolved } = collect(root);
const bad = rejected(seen);
const dev = collect(root, { dev: true });
const devBad = devRejected(dev.seen);
// the starter's fonts and those of a build-out (libs/project/brand/fonts, issue 1021)
const unlicensedFonts = [
  ...fontsWithoutLicense(join(root, 'assets/fonts')),
  ...fontsWithoutLicense(join(root, 'libs/project/brand/fonts')),
];

process.stdout.write(`licenses: ${seen.size} production packages checked\n`);
process.stdout.write(`dev licenses: ${dev.seen.size} packages checked\n`);

for (const [name, license] of bad) {
  process.stderr.write(`not on the allowlist: ${name} (${license})\n`);
}

for (const [name, license] of devBad) {
  process.stderr.write(
    `dev dependency not on the allowlist and not in DEV_EXCEPTIONS: ${name} (${license}); a reviewed exception ` +
      'goes into tools/license-lib.mjs by pull request, copyleft licenses need a product owner decision\n',
  );
}

for (const name of [...unresolved, ...dev.unresolved]) {
  process.stderr.write(
    `required dependency is not installed (run yarn install --immutable): ${name}\n`,
  );
}

for (const dir of unlicensedFonts) {
  process.stderr.write(
    `font files without a license file (OFL.txt or LICENSE) next to them: ${dir}\n`,
  );
}

const failed = [bad, devBad, unresolved, dev.unresolved, unlicensedFonts].some(
  list => list.length > 0,
);

if (seen.size === 0 || dev.seen.size === 0 || failed) {
  process.exit(1);
}

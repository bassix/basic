// Brand pipeline (issue 1021, R-41-01): a build-out rebrands without touching a starter file. It owns
// design/tokens.json (colours, font families) and the directory frontend/libs/project/brand/ with
//   brand.json  fonts (self-hosted variable families), logo (light/dark image) and extra icons (Material Symbols paths)
//   fonts/<dir>/*.woff2 + OFL.txt   the font files and their licence
//   assets/<path>                   replaces /assets/brand/<path> of the starter (favicons, manifest, banners,
//                                  header logo)
// All of it is optional; without it the starter's Jost, logo, favicons and banners stay. The tool
// validates the brand (every family of tokens.json is self-hosted and licensed, files exist, the sets are
// complete, no unsafe SVG) and writes to libs/project/basics-generated/ (gitignored): brand.json (read by
// bx-logo and bx-icon), brand/public and brand/admin (the asset trees the builds serve), brand/fonts
// (served at /fonts/brand/) and the two index.html files of the apps, with the shared Tailwind registry in
// the head and the font block replaced as needed. Usage: node tools/brand/build.mjs [--design <dir>]
// [--brand <dir>] [--out <dir>]
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { inlineGlobalProperties } from '../inline-global-properties.mjs';
import { fontsWithoutLicense } from '../license-lib.mjs';

import { variableFontsWithoutStat } from './font-tables.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Font families the starter ships itself (Jost by the index.html font block, JetBrains Mono by styles.scss). */
export const STARTER_FAMILIES = new Set(['Jost Variable', 'JetBrains Mono Variable']);
/** CSS generic families need no file. */
const GENERIC = new Set([
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'sans-serif',
  'serif',
  'monospace',
]);
export const FAVICON_SET = [
  'favicon.svg',
  'favicon.ico',
  'favicon-16.png',
  'favicon-32.png',
  'favicon-48.png',
  'favicon-64.png',
  'favicon-180.png',
  'favicon-192.png',
  'favicon-512.png',
  'site.webmanifest',
];
export const BANNER_SET = [
  'basic-banner-light-mode.jpg',
  'basic-banner-light-mode.webp',
  'basic-banner-dark-mode.jpg',
  'basic-banner-dark-mode.webp',
];
const ASSET_EXTENSIONS = /\.(svg|png|ico|jpg|webp|webmanifest)$/i;
export const MAIL_LOGO = 'mail/logo.png';

/** A path as one word of the shell, also with a blank or an apostrophe. */
const quoted = path => `'${path.replaceAll("'", String.raw`'\''`)}'`;

/** The mail logo must remain readable on a white plate in clients that force dark mode. */
function mailLogoProblem(file) {
  if (!file) {
    return `assets/${MAIL_LOGO}: required`;
  }
  const png = Buffer.isBuffer(file) ? file : readFileSync(file);

  if (
    png.length < 33 ||
    !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
    png.toString('ascii', 12, 16) !== 'IHDR'
  ) {
    return `assets/${MAIL_LOGO}: must be a PNG`;
  }

  if (png.readUInt32BE(20) !== 96 || png.readUInt32BE(16) < 1 || png.readUInt32BE(16) > 576) {
    return `assets/${MAIL_LOGO}: must be 96 px high and at most 576 px wide`;
  }

  for (let offset = 8; offset + 12 <= png.length; offset += png.readUInt32BE(offset) + 12) {
    if ([4, 6].includes(png[25]) || png.toString('ascii', offset + 4, offset + 8) === 'tRNS') {
      return `assets/${MAIL_LOGO}: alpha channel or transparency is not allowed`;
    }
  }

  return null;
}
/**
 * The mail logo of a build-out that has only an SVG logo: `logo.full` (light variant), 64 px high with 16 px white
 * padding on every side (96 px in all, at most 576 px wide), opaque on the white plate, as the starter's own file.
 * Returns a PNG rendered by vips (docs/versions.md) or an error message.
 */
function mailLogoFromSvg(svg) {
  const dir = mkdtempSync(join(tmpdir(), 'mail-logo-'));
  const out = join(dir, 'logo.png');

  try {
    const run = args => execFileSync('vips', args, { stdio: 'pipe' });

    run(['thumbnail', svg, join(dir, 'art.png'), '544', '--height', '64', '--size', 'both']);
    run(['flatten', join(dir, 'art.png'), join(dir, 'flat.png'), '--background', '255']);

    const width = Number(
      execFileSync('vipsheader', ['-f', 'width', join(dir, 'flat.png')], {
        stdio: 'pipe',
      }).toString(),
    );

    run([
      'embed',
      join(dir, 'flat.png'),
      out,
      '16',
      '16',
      String(width + 32),
      '96',
      '--extend',
      'white',
    ]);

    return { png: readFileSync(out) };
  } catch (error) {
    if (error.code === 'ENOENT') {
      return {
        error: `${error.path} not found. Install vips (including vipsheader) or provide assets/${MAIL_LOGO}.`,
      };
    }

    return {
      error: `assets/${MAIL_LOGO}: not provided and not generated from logo.full (needs the image tool vips, docs/versions.md): ${String(error.message).split('\n')[0]}`,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const NAME = /^[A-Za-z0-9][A-Za-z0-9 _-]*$/;
const DIR = /^[a-z0-9][a-z0-9-]*$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ICON_NAME = /^[a-z][a-z0-9_]*$/;
const ICON_PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9\s.,eE+-]+$/;
const PERCENT = /^\d+(\.\d+)?%$/;

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const unknownKeys = (value, allowed, where) =>
  Object.keys(value)
    .filter(key => !allowed.includes(key))
    .map(key => `${where}: unknown property "${key}"`);

/** Maps relative POSIX paths to absolute paths under `dir` and reports symlinks and odd entries in `problems`. */
function walk(dir, problems, prefix = '') {
  const files = new Map();

  if (!existsSync(dir)) {
    return files;
  }

  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const path = join(dir, entry.name);
    const name = posix.join(prefix, entry.name);

    if (lstatSync(path).isSymbolicLink()) {
      problems.push(`${name}: a symbolic link is not allowed`);
    } else if (entry.isDirectory()) {
      for (const [file, source] of walk(path, problems, name)) {
        files.set(file, source);
      }
    } else if (entry.isFile()) {
      files.set(name, path);
    }
  }

  return files;
}

/** The families tokens.json asks for (sans, heading, body, mono); an alias `{ use }` names a family already. */
export function tokenFamilies(tokens) {
  return Object.entries(tokens.font ?? {})
    .filter(([, entry]) => isObject(entry) && typeof entry.family === 'string')
    .map(([role, entry]) => ({ role, family: entry.family }));
}

/**
 * The face of the body text and the URL of its file as the website preloads it: Jost when design/tokens.json names it,
 * else the declared font of that family (the first file); tests use it to expect the right preload.
 */
export function textFont(tokens, brand) {
  const entry = tokens.font.body;
  const family = entry.family ?? tokens.font[entry.use].family;
  const font = (brand.fonts ?? []).find(item => item.family === family);

  return {
    family,
    url: font
      ? `/fonts/brand/${font.dir}/${font.files[0].file}`
      : '/fonts/jost/Jost-latin-wght.woff2?v=2f3e73bb',
  };
}

/** Problems of the brand directory and tokens.json against it; empty when the brand is complete and self-hosted. */
export function validateBrand(tokens, brandDir, brand = readBrand(brandDir)) {
  const errors = [];

  if (!isObject(brand)) {
    return ['brand.json: must be an object'];
  }

  errors.push(...unknownKeys(brand, ['fonts', 'logo', 'icons'], 'brand.json'));

  // fonts: declared families with existing, licensed WOFF2 files
  const declared = new Set();

  for (const [index, font] of (Array.isArray(brand.fonts)
    ? brand.fonts
    : brand.fonts === undefined
      ? []
      : [null]
  ).entries()) {
    const where = `brand.json fonts[${index}]`;

    if (!isObject(font)) {
      errors.push(`${where}: must be an object`);
      continue;
    }

    errors.push(...unknownKeys(font, ['family', 'dir', 'files', 'preload', 'fallback'], where));

    if (typeof font.family !== 'string' || !NAME.test(font.family)) {
      errors.push(`${where}.family: letters, digits, space, _ and - only`);
    } else {
      declared.add(font.family);
    }

    if (typeof font.dir !== 'string' || !DIR.test(font.dir)) {
      errors.push(`${where}.dir: a lowercase directory name below fonts/`);
    }

    if (!Array.isArray(font.files) || font.files.length === 0) {
      errors.push(`${where}.files: at least one file`);
    }

    for (const [fileIndex, face] of (Array.isArray(font.files) ? font.files : []).entries()) {
      const at = `${where}.files[${fileIndex}]`;

      if (
        !isObject(face) ||
        typeof face.file !== 'string' ||
        !FILE.test(face.file) ||
        !face.file.endsWith('.woff2')
      ) {
        errors.push(`${at}.file: a .woff2 file name`);
        continue;
      }

      if (!/^\d{3}( \d{3})?$/.test(face.weight ?? '')) {
        errors.push(`${at}.weight: "400" or a variable range such as "100 900"`);
      }

      if (face.style !== undefined && !['normal', 'italic'].includes(face.style)) {
        errors.push(`${at}.style: normal or italic`);
      }

      const path = join(brandDir, 'fonts', String(font.dir), face.file);

      if (!existsSync(path)) {
        errors.push(`${at}: fonts/${font.dir}/${face.file} does not exist`);
      } else if (readFileSync(path).subarray(0, 4).toString('latin1') !== 'wOF2') {
        errors.push(`${at}: fonts/${font.dir}/${face.file} is not a WOFF2 file`);
      }
    }

    const fallback = font.fallback;

    if (fallback !== undefined) {
      if (!isObject(fallback)) {
        errors.push(`${where}.fallback: must be an object`);
      } else {
        errors.push(
          ...unknownKeys(
            fallback,
            [
              'family',
              'local',
              'sizeAdjust',
              'ascentOverride',
              'descentOverride',
              'lineGapOverride',
            ],
            `${where}.fallback`,
          ),
        );

        if (typeof fallback.family !== 'string' || !NAME.test(fallback.family)) {
          errors.push(`${where}.fallback.family: letters, digits, space, _ and - only`);
        }

        if (
          !Array.isArray(fallback.local) ||
          fallback.local.length === 0 ||
          !fallback.local.every(name => NAME.test(name))
        ) {
          errors.push(`${where}.fallback.local: system font names`);
        }

        for (const key of ['sizeAdjust', 'ascentOverride', 'descentOverride', 'lineGapOverride']) {
          if (fallback[key] !== undefined && !PERCENT.test(fallback[key])) {
            errors.push(`${where}.fallback.${key}: a percentage such as "95.7%"`);
          }
        }
      }
    }
  }

  if (declared.size > 0) {
    errors.push(
      ...fontsWithoutLicense(join(brandDir, 'fonts')).map(
        dir => `${relative(brandDir, dir)}: font files without an OFL.txt or LICENSE next to them`,
      ),
    );
  }

  // Everything below fonts/ is served, so a file that brand.json does not name is checked as well.
  errors.push(
    ...variableFontsWithoutStat(join(brandDir, 'fonts')).map(
      path =>
        `${relative(brandDir, path)}: variable font without the table STAT; Safari, iPhone and iPad draw all its weights thin. Take the file as its publisher offers it, or keep STAT when you subset it (docs/fonts.md, "A variable font needs STAT")`,
    ),
  );

  // every family of tokens.json is self-hosted (starter or declared) or a CSS generic family: no name is forbidden
  for (const { role, family } of tokenFamilies(tokens)) {
    if (!STARTER_FAMILIES.has(family) && !declared.has(family) && !GENERIC.has(family)) {
      errors.push(
        `tokens.json font.${role}.family "${family}" is not self-hosted: declare it with its files in frontend/libs/project/brand/brand.json (fonts) or use a family of the starter (${[...STARTER_FAMILIES].join(', ')})`,
      );
    }
  }

  /* logo */ if (brand.logo !== undefined) {
    if (!isObject(brand.logo)) {
      errors.push('brand.json logo: must be an object');
    } else {
      errors.push(...unknownKeys(brand.logo, ['full', 'wordmark', 'mark'], 'brand.json logo'));

      if (!isObject(brand.logo.full)) {
        errors.push('brand.json logo.full: required (the other variants fall back to it)');
      }

      for (const [variant, image] of Object.entries(brand.logo)) {
        const where = `brand.json logo.${variant}`;

        if (!isObject(image)) {
          continue;
        }

        errors.push(...unknownKeys(image, ['light', 'dark', 'width', 'height'], where));

        for (const key of ['width', 'height']) {
          if (!Number.isInteger(image[key]) || image[key] < 1) {
            errors.push(`${where}.${key}: a positive integer (px of the artwork)`);
          }
        }

        for (const key of ['light', 'dark']) {
          if (image[key] === undefined && key === 'dark') {
            continue;
          }

          if (
            typeof image[key] !== 'string' ||
            !/^[A-Za-z0-9][A-Za-z0-9/_.-]*\.(svg|png|webp)$/.test(image[key]) ||
            image[key].includes('..')
          ) {
            errors.push(`${where}.${key}: a path below assets/ ending in .svg, .png or .webp`);
          } else if (!existsSync(join(brandDir, 'assets', image[key]))) {
            errors.push(`${where}.${key}: assets/${image[key]} does not exist`);
          }
        }
      }
    }
  }

  /* icons */ if (brand.icons !== undefined) {
    if (!isObject(brand.icons)) {
      errors.push('brand.json icons: must be an object of name: SVG path');
    } else {
      for (const [name, path] of Object.entries(brand.icons)) {
        if (!ICON_NAME.test(name)) {
          errors.push(`brand.json icons.${name}: a lowercase name with digits and _`);
        } else if (typeof path !== 'string' || path.length < 20 || !ICON_PATH.test(path)) {
          errors.push(
            `brand.json icons.${name}: the d attribute of a path (viewBox 0 -960 960 960)`,
          );
        }
      }
    }
  }

  // assets overlay: allowed types, no script in an SVG, complete sets
  const problems = [];
  const assets = walk(join(brandDir, 'assets'), problems);

  errors.push(...problems.map(problem => `assets/${problem}`));

  for (const [name, path] of assets) {
    if (!ASSET_EXTENSIONS.test(name)) {
      errors.push(
        `assets/${name}: only svg, png, ico, jpg, webp and webmanifest files replace brand assets`,
      );
    } else if (
      /\.svg$/i.test(name) &&
      /<script|javascript:|\son[a-z]+\s*=/i.test(readFileSync(path, 'utf8'))
    ) {
      errors.push(`assets/${name}: an SVG must not contain a script or an event handler`);
    }
  }

  for (const [folder, set] of [
    ['favicon', FAVICON_SET],
    ['banner', BANNER_SET],
  ]) {
    const present = set.filter(file => assets.has(`${folder}/${file}`));

    if (present.length > 0 && present.length < set.length) {
      errors.push(
        `assets/${folder}: replace the whole set, missing ${set.filter(file => !present.includes(file)).join(', ')}`,
      );
    }
  }

  return errors;
}

/** brand.json of the brand directory; an absent file is the empty brand. */
export function readBrand(brandDir) {
  const file = join(brandDir, 'brand.json');

  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}

const faceCss = (font, prefix) =>
  font.files
    .map(
      face => `      @font-face {
        font-family: '${font.family}';
        font-style: ${face.style ?? 'normal'};
        font-display: swap;
        font-weight: ${face.weight};
        src: url('${prefix}fonts/brand/${font.dir}/${face.file}') format('woff2-variations');
      }
`,
    )
    .join('\n');

const fallbackCss = fallback => `      @font-face {
        font-family: '${fallback.family}';
        src: ${fallback.local.map(name => `local('${name}')`).join(', ')};
${[
  ['size-adjust', 'sizeAdjust'],
  ['ascent-override', 'ascentOverride'],
  ['descent-override', 'descentOverride'],
  ['line-gap-override', 'lineGapOverride'],
]
  .filter(([, key]) => fallback[key] !== undefined)
  .map(([css, key]) => `        ${css}: ${fallback[key]};\n`)
  .join('')}      }
`;

// The list of allowed theme ids that the init script of index.html checks the bx_theme cookie against (issue 1099).
const THEME_LIST = /(read\('bx_theme', )\[[^\]]*\]/;
const THEME_ORDER = ['basic', 'indigo', 'terracotta', 'sunset'];
const BEGIN = /^[ \t]*<!-- brand:fonts:begin -->\n/m;
const END = /^[ \t]*<!-- brand:fonts:end -->\n/m;

/**
 * The index.html of an app from its template: the marked font block stays (Jost, the default) when tokens.json uses
 * Jost, and the declared fonts of the brand follow; without Jost the starter block is replaced. `prefix` is '/' for the
 * website and '' for the admin (relative to its base). The theme list of the init script becomes the themes that
 * tokens.json declares, so a stored preference for a removed theme is ignored before the first paint.
 */
export function renderIndex(template, tokens, brand, prefix) {
  const begin = BEGIN.exec(template);
  const end = END.exec(template);

  if (!begin || !end || end.index < begin.index) {
    throw new Error(
      'index.html template: the font block is not marked with brand:fonts:begin and brand:fonts:end',
    );
  }

  if (!THEME_LIST.test(template)) {
    throw new Error(
      "index.html template: the init script has no read('bx_theme', [...]) list of themes",
    );
  }

  const themes = THEME_ORDER.filter(id => Object.hasOwn(tokens.themes ?? {}, id));
  const withThemes = template.replace(THEME_LIST, `$1[${themes.map(id => `'${id}'`).join(', ')}]`);
  // the theme list may sit before the font block and change its length: locate the markers again in the text that is
  // sliced, never with the offsets of the template (#1149: a one-theme build-out lost the start of its favicon links)
  const from = BEGIN.exec(withThemes);
  const to = END.exec(withThemes);

  if (!from || !to || to.index < from.index) {
    throw new Error(
      'index.html template: the font block markers moved while the theme list was rewritten',
    );
  }

  const block = withThemes.slice(from.index + from[0].length, to.index);
  const fonts = brand.fonts ?? [];
  const usesJost = tokenFamilies(tokens).some(({ family }) => family === 'Jost Variable');
  let out = usesJost || fonts.length === 0 ? block : '';

  if (fonts.length > 0) {
    const style = /<style( nonce="[^"]*")?>/.exec(block)?.[0] ?? '<style>';
    const preloads = fonts
      .filter(font => font.preload === true)
      .flatMap(font =>
        font.files.map(
          face => `    <link
      rel="preload"
      href="${prefix}fonts/brand/${font.dir}/${face.file}"
      as="font"
      type="font/woff2"
      crossorigin
    />
`,
        ),
      );
    const rules = fonts.flatMap(font => [
      faceCss(font, prefix),
      ...(font.fallback ? [fallbackCss(font.fallback)] : []),
    ]);

    out += `${preloads.join('')}    <!-- Self-hosted fonts of the build-out (frontend/libs/project/brand/brand.json). -->
    ${style}
${rules.join('\n')}    </style>
`;
  }

  return withThemes.slice(0, from.index) + out + withThemes.slice(to.index + to[0].length);
}

/** Write `files` ({relative path: Buffer | absolute source path}) to `dest`, only what differs; remove the rest. */
function syncTree(files, dest) {
  const wanted = new Set(files.keys());

  mkdirSync(dest, { recursive: true });

  for (const [name, source] of files) {
    const target = join(dest, name);
    const content = Buffer.isBuffer(source) ? source : readFileSync(source);

    if (!existsSync(target) || !readFileSync(target).equals(content)) {
      mkdirSync(dirname(target), { recursive: true });
      Buffer.isBuffer(source) ? writeFileSync(target, content) : copyFileSync(source, target);
    }
  }

  for (const name of walk(dest, []).keys()) {
    if (!wanted.has(name)) {
      rmSync(join(dest, name));
    }
  }

  pruneEmpty(dest);
}

/** Remove the empty directories below `dir` (not `dir` itself). */
function pruneEmpty(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const path = join(dir, entry.name);

      pruneEmpty(path);

      if (readdirSync(path).length === 0) {
        rmSync(path, { recursive: true });
      }
    }
  }
}

/** Validate and write everything; returns the problems (nothing is written when there are any). */
export function buildBrand({ tokens, brandDir, publicDir, templates, outDir, warn = () => {} }) {
  const brand = readBrand(brandDir);
  const errors = validateBrand(tokens, brandDir, brand);

  if (errors.length > 0) {
    return errors;
  }

  const problems = [];
  const starter = walk(join(publicDir, 'assets', 'brand'), problems);
  const overlay = walk(join(brandDir, 'assets'), problems);
  const merged = new Map([...starter, ...overlay]);
  const fullLogo = brand.logo?.full?.light;
  // Only a brand without its own logo can inherit the starter's mail artwork.
  if (!overlay.has(MAIL_LOGO) && fullLogo) {
    if (!fullLogo.endsWith('.svg')) {
      return [...problems, `logo.full.light is not an SVG. Provide assets/${MAIL_LOGO}.`];
    }

    const made = mailLogoFromSvg(join(brandDir, 'assets', fullLogo));

    if (made.error) {
      return [...problems, made.error];
    }

    merged.set(MAIL_LOGO, made.png);
  }

  const logoProblem = mailLogoProblem(merged.get(MAIL_LOGO));

  if (logoProblem !== null || problems.length > 0) {
    return [...problems, ...(logoProblem === null ? [] : [logoProblem])];
  }
  const logoFiles = Object.values(brand.logo ?? {}).flatMap(image =>
    [image.light, image.dark].filter(Boolean),
  );
  const admin = new Map(
    [...merged].filter(([name]) =>
      ['favicon/favicon.svg', 'favicon/favicon.ico', ...logoFiles].includes(name),
    ),
  );
  const prefixed = map =>
    new Map([...map].map(([name, source]) => [posix.join('assets', 'brand', name), source]));

  syncTree(prefixed(merged), join(outDir, 'brand', 'public'));
  syncTree(prefixed(admin), join(outDir, 'brand', 'admin'));

  if (Buffer.isBuffer(merged.get(MAIL_LOGO))) {
    const made = join(outDir, 'brand', 'public', 'assets', 'brand', MAIL_LOGO);
    warn(
      `the mail logo was made from the SVG logo with vips. The pipeline has no vips, its jobs would stop. Commit the file: mkdir -p ${quoted(join(brandDir, 'assets', 'mail'))} && cp ${quoted(made)} ${quoted(join(brandDir, 'assets', MAIL_LOGO))}`,
    );
  }
  syncTree(walk(join(brandDir, 'fonts'), []), join(outDir, 'brand', 'fonts'));

  for (const [app, prefix] of [
    ['public', '/'],
    ['admin', ''],
  ]) {
    const index = join(outDir, 'brand', `${app}-index.html`);
    const html = inlineGlobalProperties(
      renderIndex(readFileSync(templates[app], 'utf8'), tokens, brand, prefix),
    );

    mkdirSync(dirname(index), { recursive: true });

    if (!existsSync(index) || readFileSync(index, 'utf8') !== html) {
      writeFileSync(index, html);
    }
  }

  const config = `${JSON.stringify({ logo: brand.logo ?? null, icons: brand.icons ?? {} }, null, 2)}\n`;
  const configFile = join(outDir, 'brand.json');

  if (!existsSync(configFile) || readFileSync(configFile, 'utf8') !== config) {
    writeFileSync(configFile, config);
  }

  return [];
}

function main() {
  const option = (name, fallback) => {
    const index = process.argv.indexOf(name);

    return index === -1 ? fallback : resolve(process.argv[index + 1] ?? '');
  };
  const designDir = option('--design', join(root, '..', 'design'));
  const errors = buildBrand({
    tokens: JSON.parse(readFileSync(join(designDir, 'tokens.json'), 'utf8')),
    brandDir: option('--brand', join(root, 'libs', 'project', 'brand')),
    publicDir: join(root, 'apps', 'public', 'public'),
    templates: {
      public: join(root, 'apps', 'public', 'src', 'index.html'),
      admin: join(root, 'apps', 'admin', 'src', 'index.html'),
    },
    outDir: option('--out', join(root, 'libs', 'project', 'basics-generated')),
    warn: message => process.stderr.write(`brand: warning - ${message}\n`),
  });

  if (errors.length > 0) {
    process.stderr.write(
      `brand: invalid (${errors.length}), nothing written\n${errors.map(e => `  ${e}\n`).join('')}`,
    );
    process.exit(1);
  }

  process.stdout.write('brand: ok\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}

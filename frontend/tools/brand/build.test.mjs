// Tests of the brand pipeline (issue 1021): a build-out rebrands through design/tokens.json and libs/project/brand/
// without a starter file. Fonts and images are synthetic, written to a temp directory; no customer asset is committed.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { tempBase } from '../temp-base.mjs';

import { pngSize } from './../tokens/emit-email.mjs';
import {
  BANNER_SET,
  buildBrand,
  FAVICON_SET,
  MAIL_LOGO,
  renderIndex,
  validateBrand,
} from './build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const design = join(root, '..', 'design');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const templates = {
  public: join(root, 'apps/public/src/index.html'),
  admin: join(root, 'apps/admin/src/index.html'),
};
const publicDir = join(root, 'apps/public/public');

// the second brand: the fixture merged over the starter default, as the guards of the tokens do
const merge = (target, patch) => {
  for (const [key, value] of Object.entries(patch)) {
    if (!key.startsWith('$')) {
      target[key] =
        value && typeof value === 'object' && !Array.isArray(value) && !('family' in value)
          ? merge(target[key] ?? {}, value)
          : value;
    }
  }

  return target;
};
const secondBrand = () =>
  merge(
    read(join(design, 'tokens.default.json')),
    read(join(here, '..', 'tokens', 'fixtures', 'second-brand.json')),
  );

const WOFF2 = Buffer.concat([Buffer.from('wOF2', 'latin1'), Buffer.alloc(64)]);
// One table in the directory: fvar, a variable font that says nothing about its weights (#3065).
const WITHOUT_STAT = Buffer.from(WOFF2);
WITHOUT_STAT.writeUInt16BE(1, 12);
WITHOUT_STAT[48] = 47;
// Every folder a case creates goes when the file ends, also when a case fails (#1895).
const made = [];
after(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })));
const tmp = () => {
  const dir = mkdtempSync(join(tempBase(), 'brand-'));

  made.push(dir);

  return dir;
};
const put = (dir, path, content) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
};
const family = (name, dir, extra = {}) => ({
  family: `${name} Variable`,
  dir,
  files: [{ file: `${name}-latin-wght.woff2`, weight: '100 900' }],
  preload: true,
  fallback: {
    family: `${name} Fallback`,
    local: ['Arial'],
    sizeAdjust: '102.5%',
    ascentOverride: '95%',
    descentOverride: '25%',
    lineGapOverride: '0%',
  },
  ...extra,
});

/** A brand directory with Lexend and Inter, a logo with a dark variant and a complete favicon set. */
function brandDir({ licence = true } = {}) {
  const dir = tmp();

  for (const [name, folder] of [
    ['Lexend', 'lexend'],
    ['Inter', 'inter'],
  ]) {
    put(dir, `fonts/${folder}/${name}-latin-wght.woff2`, WOFF2);

    if (licence) {
      put(dir, `fonts/${folder}/OFL.txt`, 'SIL Open Font License, Version 1.1');
    }
  }

  put(
    dir,
    'assets/header/logo.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="140"><rect width="600" height="140" fill="#0b2239"/></svg>',
  );
  put(
    dir,
    'assets/header/logo-dark.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="140"><rect width="600" height="140" fill="#ffffff"/></svg>',
  );

  for (const file of FAVICON_SET) {
    put(
      dir,
      `assets/favicon/${file}`,
      file.endsWith('.svg') ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : `second brand ${file}`,
    );
  }

  put(
    dir,
    'brand.json',
    JSON.stringify({
      fonts: [family('Lexend', 'lexend'), family('Inter', 'inter')],
      logo: {
        full: { light: 'header/logo.svg', dark: 'header/logo-dark.svg', width: 600, height: 140 },
      },
      icons: { flag: 'M480-200 L200-760 H760 Z M300-300 H660 V-700' },
    }),
  );

  return dir;
}
const edit = (dir, change) => {
  const brand = read(join(dir, 'brand.json'));

  change(brand);
  writeFileSync(join(dir, 'brand.json'), JSON.stringify(brand));
};

describe('the brand of this checkout', () => {
  it('is complete: every family of design/tokens.json is self-hosted and licensed', () => {
    assert.deepEqual(
      validateBrand(read(join(design, 'tokens.json')), join(root, 'libs/project/brand')),
      [],
    );
  });

  it('keeps the font block of the templates for the starter default: only the markers go', () => {
    for (const [app, prefix] of [
      ['public', '/'],
      ['admin', ''],
    ]) {
      const template = readFileSync(templates[app], 'utf8');

      assert.equal(
        renderIndex(template, read(join(design, 'tokens.default.json')), {}, prefix),
        template.replace(/^[ \t]*<!-- brand:fonts:(begin|end) -->\n/gm, ''),
      );
    }
  });

  it('fails when a template lost its font markers', () => {
    assert.throws(() => renderIndex('<html></html>', {}, {}, '/'), /brand:fonts:begin/);
  });
});

// Font and asset tests also run on machines without vips.
function completeBrandDir() {
  const dir = brandDir();

  put(dir, `assets/${MAIL_LOGO}`, readFileSync(join(publicDir, 'assets/brand', MAIL_LOGO)));

  return dir;
}

describe('themes and the accent font of a build-out (issue 1099)', () => {
  const accent = () => {
    const tokens = secondBrand();

    tokens.font.accent = {
      family: 'Caveat Variable',
      fallbacks: ['cursive'],
      source: 'Caveat (SIL OFL 1.1)',
    };

    return tokens;
  };

  it('limits the theme list of the init scripts to the declared themes, the starter keeps four', () => {
    const one = secondBrand();

    one.themes = { basic: one.themes.basic };

    for (const [app, prefix] of [
      ['public', '/'],
      ['admin', ''],
    ]) {
      const template = readFileSync(templates[app], 'utf8');

      assert.match(renderIndex(template, one, {}, prefix), /read\('bx_theme', \['basic'\]\)/);
      // a shorter theme list before the font block must not shift the slices: nothing else changes (#1149)
      const expected = template
        .replace(/(read\('bx_theme', )\[[^\]]*\]/, "$1['basic']")
        .replace(/^[ \t]*<!-- brand:fonts:(begin|end) -->\n/gm, '');
      assert.equal(
        renderIndex(template, one, {}, prefix),
        expected,
        `${app}: only the theme list changes`,
      );
      assert.match(
        renderIndex(template, secondBrand(), {}, prefix),
        /read\('bx_theme', \['basic', 'indigo', 'terracotta', 'sunset'\]\)/,
      );
    }

    assert.throws(
      () => renderIndex('<!-- brand:fonts:begin -->\n<!-- brand:fonts:end -->\n', one, {}, '/'),
      /read\('bx_theme'/,
    );
  });

  it('self-hosts the accent family through brand.json like any other: undeclared it fails, declared it passes', () => {
    const dir = completeBrandDir();

    assert.match(
      validateBrand(accent(), dir).join('\n'),
      /font\.accent\.family "Caveat Variable" is not self-hosted/,
    );

    put(dir, 'fonts/caveat/Caveat-latin-wght.woff2', WOFF2);
    put(dir, 'fonts/caveat/OFL.txt', 'SIL Open Font License, Version 1.1');
    edit(dir, brand => brand.fonts.push(family('Caveat', 'caveat', { preload: false })));
    assert.deepEqual(validateBrand(accent(), dir), []);

    const out = tmp();

    assert.deepEqual(
      buildBrand({ tokens: accent(), brandDir: dir, publicDir, templates, outDir: out }),
      [],
    );

    const site = readFileSync(join(out, 'brand/public-index.html'), 'utf8');

    assert.match(
      site,
      /font-family: 'Caveat Variable';[^}]*url\('\/fonts\/brand\/caveat\/Caveat-latin-wght\.woff2'\)/,
    );
    assert.doesNotMatch(site, /rel="preload"\s+href="\/fonts\/brand\/caveat/);
  });
});

describe('a second brand (Lexend headings, Inter text)', () => {
  it('fails while the families are not self-hosted: the message names the way, no family name is forbidden', () => {
    const errors = validateBrand(secondBrand(), tmp());

    assert.equal(errors.length, 2);
    assert.match(
      errors.join('\n'),
      /font\.sans\.family "Inter Variable" is not self-hosted: declare it/,
    );
    assert.match(errors.join('\n'), /font\.heading\.family "Lexend Variable" is not self-hosted/);
  });

  it('passes with its fonts, logo, icons and favicons in the build-out path', () => {
    assert.deepEqual(validateBrand(secondBrand(), completeBrandDir()), []);
  });

  it('preloads only explicitly flagged families, including their requested faces', () => {
    const brand = {
      fonts: [
        family('Lexend', 'lexend', { preload: false }),
        family('Inter', 'inter', { preload: false }),
      ],
    };
    brand.fonts[1].files.push({ file: 'Inter-italic.woff2', weight: '100 900', style: 'italic' });
    const template = readFileSync(templates.public, 'utf8');
    for (const prefix of ['/', '']) {
      assert.doesNotMatch(renderIndex(template, secondBrand(), brand, prefix), /rel="preload"/);
      brand.fonts[1].preload = true;
      const site = renderIndex(template, secondBrand(), brand, prefix);
      assert.doesNotMatch(site, /rel="preload"\s+href="[^"]*lexend/);
      for (const file of ['Inter-latin-wght.woff2', 'Inter-italic.woff2']) {
        assert.ok(site.includes(`href="${prefix}fonts/brand/inter/${file}"`));
      }
      assert.equal((site.match(/rel="preload"/g) ?? []).length, 2);
      brand.fonts[1].preload = false;
    }
    delete brand.fonts[0].preload;
    assert.doesNotMatch(renderIndex(template, secondBrand(), brand, '/'), /rel="preload"/);
  });

  it('is built: its fonts replace the Jost block of both index files, the admin keeps its nonce', () => {
    const dir = completeBrandDir();
    const out = tmp();

    assert.deepEqual(
      buildBrand({ tokens: secondBrand(), brandDir: dir, publicDir, templates, outDir: out }),
      [],
    );

    const site = readFileSync(join(out, 'brand/public-index.html'), 'utf8');
    const admin = readFileSync(join(out, 'brand/admin-index.html'), 'utf8');

    assert.match(site, /rel="preload"\s+href="\/fonts\/brand\/lexend\/Lexend-latin-wght\.woff2"/);
    assert.match(
      site,
      /font-family: 'Inter Variable';[^}]*url\('\/fonts\/brand\/inter\/Inter-latin-wght\.woff2'\) format\('woff2-variations'\)/,
    );
    assert.match(
      site,
      /font-family: 'Lexend Fallback';\s*src: local\('Arial'\);\s*size-adjust: 102\.5%;/,
    );
    assert.doesNotMatch(site, /Jost/);
    assert.match(
      admin,
      /<style nonce="__CSP_NONCE__">\s*@font-face \{\s*font-family: 'Lexend Variable';/,
    );
    assert.match(admin, /href="fonts\/brand\/lexend\/Lexend-latin-wght\.woff2"/);
    assert.doesNotMatch(admin, /Jost/);
    assert.ok(existsSync(join(out, 'brand/fonts/lexend/OFL.txt')));
  });

  it('serves the replaced favicons at the starter paths and the rest of the starter set as before; the admin gets favicon and logo only', () => {
    const out = tmp();

    buildBrand({
      tokens: secondBrand(),
      brandDir: completeBrandDir(),
      publicDir,
      templates,
      outDir: out,
    });

    const served = join(out, 'brand/public/assets/brand');

    assert.equal(
      readFileSync(join(served, 'favicon/favicon-180.png'), 'utf8'),
      'second brand favicon-180.png',
    );
    assert.deepEqual(
      readFileSync(join(served, 'banner/basic-banner-light-mode.jpg')),
      readFileSync(join(publicDir, 'assets/brand/banner/basic-banner-light-mode.jpg')),
    );
    assert.ok(existsSync(join(served, 'header/logo-dark.svg')));
    assert.ok(existsSync(join(out, 'brand/admin/assets/brand/favicon/favicon.ico')));
    assert.ok(existsSync(join(out, 'brand/admin/assets/brand/header/logo.svg')));
    assert.equal(existsSync(join(out, 'brand/admin/assets/brand/banner')), false);
  });

  it('hands the logo and the icons to the app and removes what the brand no longer has', () => {
    const dir = completeBrandDir();
    const out = tmp();

    buildBrand({ tokens: secondBrand(), brandDir: dir, publicDir, templates, outDir: out });
    assert.deepEqual(read(join(out, 'brand.json')), {
      logo: read(join(dir, 'brand.json')).logo,
      icons: { flag: 'M480-200 L200-760 H760 Z M300-300 H660 V-700' },
    });

    buildBrand({
      tokens: read(join(design, 'tokens.default.json')),
      brandDir: tmp(),
      publicDir,
      templates,
      outDir: out,
    });
    assert.deepEqual(read(join(out, 'brand.json')), { logo: null, icons: {} });
    assert.equal(existsSync(join(out, 'brand/public/assets/brand/header/logo-dark.svg')), false);
    assert.equal(existsSync(join(out, 'brand/fonts/lexend')), false);
  });
});

describe('a broken brand', () => {
  const cases = [
    [
      'a font without a licence file',
      { licence: false },
      () => {},
      /font files without an OFL\.txt or LICENSE/,
    ],
    [
      'a font file that is not WOFF2',
      {},
      dir => put(dir, 'fonts/inter/Inter-latin-wght.woff2', 'not a font'),
      /Inter-latin-wght\.woff2 is not a WOFF2 file/,
    ],
    [
      'a variable font without STAT, also one that brand.json does not name',
      {},
      dir => put(dir, 'fonts/inter/Inter-more.woff2', WITHOUT_STAT),
      /fonts\/inter\/Inter-more\.woff2: variable font without the table STAT; Safari, iPhone and iPad/,
    ],
    [
      'a font file that does not exist',
      {},
      dir => edit(dir, b => (b.fonts[0].files[0].file = 'Missing.woff2')),
      /fonts\/lexend\/Missing\.woff2 does not exist/,
    ],
    [
      'a family name that could break the CSS',
      {},
      dir => edit(dir, b => (b.fonts[1].family = "Inter'; } body { display: none")),
      /family: letters, digits/,
    ],
    [
      'a font URL that leaves its directory',
      {},
      dir => edit(dir, b => (b.fonts[0].dir = '../x')),
      /dir: a lowercase directory name/,
    ],
    [
      'an unknown property',
      {},
      dir => edit(dir, b => (b.colour = 1)),
      /brand\.json: unknown property "colour"/,
    ],
    [
      'a logo file that does not exist',
      {},
      dir => edit(dir, b => (b.logo.full.light = 'header/none.svg')),
      /assets\/header\/none\.svg does not exist/,
    ],
    [
      'a logo without the full variant',
      {},
      dir => edit(dir, b => (b.logo = { mark: b.logo.full })),
      /logo\.full: required/,
    ],
    [
      'a logo path outside assets',
      {},
      dir => edit(dir, b => (b.logo.full.light = '../fonts/lexend/OFL.txt')),
      /logo\.full\.light: a path below assets/,
    ],
    [
      'an icon with script in its path',
      {},
      dir => edit(dir, b => (b.icons.flag = '<script>alert(1)</script>')),
      /icons\.flag: the d attribute/,
    ],
    [
      'an icon name with capitals',
      {},
      dir => edit(dir, b => (b.icons.Flag = b.icons.flag)),
      /icons\.Flag/,
    ],
    [
      'half a favicon set',
      {},
      dir => rmFile(dir, 'assets/favicon/favicon-512.png'),
      /assets\/favicon: replace the whole set, missing favicon-512\.png/,
    ],
    [
      'one banner only',
      {},
      dir => put(dir, 'assets/banner/basic-banner-light-mode.jpg', 'x'),
      new RegExp(`assets/banner: replace the whole set, missing ${BANNER_SET.slice(1).join(', ')}`),
    ],
    [
      'an SVG with a script',
      {},
      dir => put(dir, 'assets/favicon/favicon.svg', '<svg><script>alert(1)</script></svg>'),
      /favicon\.svg: an SVG must not contain a script/,
    ],
    [
      'an SVG with an event handler',
      {},
      dir => put(dir, 'assets/header/logo.svg', '<svg onload="x()"/>'),
      /logo\.svg: an SVG must not contain a script or an event handler/,
    ],
    [
      'a file type that is not an image',
      {},
      dir => put(dir, 'assets/header/run.html', '<p/>'),
      /run\.html: only svg, png, ico, jpg, webp and webmanifest/,
    ],
    [
      'a symbolic link',
      {},
      dir => symlinkSync('/etc/hosts', join(dir, 'assets/header/hosts.svg')),
      /hosts\.svg: a symbolic link is not allowed/,
    ],
  ];

  function rmFile(dir, path) {
    return spawnSync('rm', [join(dir, path)]).status === 0;
  }

  for (const [name, options, change, pattern] of cases) {
    it(`reports ${name}`, () => {
      const dir = brandDir(options);

      change(dir);
      assert.match(validateBrand(secondBrand(), dir).join('\n'), pattern);
    });
  }

  it('writes nothing', () => {
    const dir = brandDir({ licence: false });
    const out = tmp();

    assert.notDeepEqual(
      buildBrand({ tokens: secondBrand(), brandDir: dir, publicDir, templates, outDir: out }),
      [],
    );
    assert.equal(existsSync(join(out, 'brand.json')), false);
  });

  const noLogoDir = () => {
    const dir = brandDir();

    edit(dir, brand => delete brand.logo);

    return dir;
  };

  it('requires an opaque mail PNG with the fixed dimensions before writing any output', () => {
    const png = readFileSync(join(publicDir, 'assets/brand', MAIL_LOGO));
    const invalid = change => {
      const copy = Buffer.from(png);

      change(copy);
      return copy;
    };

    const transparency = Buffer.concat([
      png.subarray(0, 33),
      Buffer.from('0000000074524e5300000000', 'hex'),
      png.subarray(33),
    ]);

    for (const content of [
      null,
      Buffer.from('not PNG'),
      invalid(b => b.writeUInt32BE(95, 20)),
      invalid(b => b.writeUInt32BE(577, 16)),
      invalid(b => (b[25] = 6)),
      transparency,
    ]) {
      const dir = tmp();
      const out = tmp();
      // Without a logo, the starter's file is used.
      const noLogo = brandDir();

      edit(noLogo, brand => delete brand.logo);

      if (content !== null) {
        put(dir, `assets/brand/${MAIL_LOGO}`, content);
      }

      assert.match(
        buildBrand({
          tokens: secondBrand(),
          brandDir: noLogo,
          publicDir: dir,
          templates,
          outDir: out,
        }).join('\n'),
        /mail\/logo\.png:/,
      );
      assert.equal(existsSync(join(out, 'brand.json')), false);
    }

    const out = tmp();

    assert.deepEqual(
      buildBrand({
        tokens: secondBrand(),
        brandDir: noLogoDir(),
        publicDir,
        templates,
        outDir: out,
      }),
      [],
    );
    assert.deepEqual(readFileSync(join(out, 'brand/public/assets/brand', MAIL_LOGO)), png);
  });

  // the generation needs vips (docs/versions.md); the starter CI image has none, the Docker image of the frontend does
  const vips = spawnSync('vips', ['--version']).status === 0;

  it('generates the mail logo from an SVG-only logo.full: 96 px high, opaque, white padding, never the starter file', {
    skip: !vips && 'vips is not installed',
  }, () => {
    // blanks and an apostrophe in the paths: the command must survive them
    const out = join(tmp(), "it's out");
    const dir = join(tmp(), 'own brand');
    cpSync(brandDir(), dir, { recursive: true });
    const warnings = [];

    assert.deepEqual(
      buildBrand({
        tokens: secondBrand(),
        brandDir: dir,
        publicDir,
        templates,
        outDir: out,
        warn: message => warnings.push(message),
      }),
      [],
    );
    // the pipeline has no vips (issue 3037): said before the push, with the command that puts the file in its place
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /pipeline has no vips/);
    execFileSync('sh', ['-c', warnings[0].slice(warnings[0].indexOf('mkdir'))]);
    assert.deepEqual(
      readFileSync(join(dir, 'assets', MAIL_LOGO)),
      readFileSync(join(out, 'brand/public/assets/brand', MAIL_LOGO)),
    );

    const png = readFileSync(join(out, 'brand/public/assets/brand', MAIL_LOGO));
    const [width, height] = pngSize(png);

    assert.notDeepEqual(png, readFileSync(join(publicDir, 'assets/brand', MAIL_LOGO)));
    assert.equal(height, 96);
    // vips can round the fractional artwork width up or down before adding 2 x 16 px padding.
    const expectedWidth = (600 * 64) / 140 + 32;

    assert.ok(
      Math.abs(width - expectedWidth) < 1,
      `expected width within one pixel of ${expectedWidth}, got ${width}`,
    );
    assert.equal(png[25], 2); // RGB, no alpha channel
  });

  it('keeps the PNG of the build-out over a generated one', () => {
    const dir = brandDir();
    const png = readFileSync(join(publicDir, 'assets/brand', MAIL_LOGO));
    const out = tmp();

    put(dir, `assets/${MAIL_LOGO}`, png);
    assert.deepEqual(
      buildBrand({
        tokens: secondBrand(),
        brandDir: dir,
        publicDir,
        templates,
        outDir: out,
        warn: assert.fail,
      }),
      [],
    );
    assert.deepEqual(readFileSync(join(out, 'brand/public/assets/brand', MAIL_LOGO)), png);
  });

  it('accepts a CSS generic family in tokens.json and the families of the starter', () => {
    const tokens = read(join(design, 'tokens.default.json'));

    tokens.font.heading = { family: 'system-ui', fallbacks: ['sans-serif'], source: 'system' };
    assert.deepEqual(validateBrand(tokens, tmp()), []);
  });
});

describe('command line', () => {
  function withoutVips(dir, out, tokens) {
    const designCopy = tmp();

    put(designCopy, 'tokens.json', JSON.stringify(tokens));

    return spawnSync(
      process.execPath,
      [join(here, 'build.mjs'), '--design', designCopy, '--brand', dir, '--out', out],
      { encoding: 'utf8', env: { ...process.env, PATH: tmp() } },
    );
  }

  it('builds the shared conformance profile brand without vips', () => {
    const work = tmp();
    const out = tmp();
    const dir = join(work, 'frontend/libs/project/brand');
    const script = readFileSync(join(root, '../bin/build-out-conformance.sh'), 'utf8');
    // Run the profile's token and artwork setup up to the gated tokens:build command.
    const start = script.indexOf("\n\tjq '", script.indexOf('\nprofile() {'));
    const end = script.indexOf('\n\tbin/resource-gate.sh "Conformance tokens"');

    assert.ok(start >= 0 && end > start);
    for (const path of [
      'design/tokens.default.json',
      'frontend/assets/fonts/jost',
      'frontend/apps/public/public/assets/brand',
    ]) {
      cpSync(join(root, '..', path), join(work, path), { recursive: true });
    }
    const setup = spawnSync('bash', ['-eu', '-c', script.slice(start, end)], {
      cwd: work,
      encoding: 'utf8',
    });

    assert.equal(setup.status, 0, setup.stderr);
    assert.equal(read(join(dir, 'brand.json')).logo.full.light, 'header/logo.svg');
    const result = withoutVips(dir, out, read(join(work, 'design/tokens.json')));

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      readFileSync(join(out, 'brand/public/assets/brand', MAIL_LOGO)),
      readFileSync(join(dir, 'assets', MAIL_LOGO)),
    );
  });

  it('rejects a project SVG without vips or a project mail PNG before writing anything', () => {
    const out = tmp();
    const result = withoutVips(brandDir(), out, secondBrand());

    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /vips not found/i);
    assert.match(result.stderr, /install vips.*or provide assets\/mail\/logo\.png/i);
    assert.deepEqual(readdirSync(out), []);
  });

  it('requires a project mail PNG for a raster logo', () => {
    const dir = brandDir();
    const out = tmp();

    edit(dir, brand => (brand.logo.full.light = 'favicon/favicon-180.png'));
    const result = withoutVips(dir, out, secondBrand());

    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /provide assets\/mail\/logo\.png/i);
    assert.deepEqual(readdirSync(out), []);
  });

  it('keeps the starter mail PNG without vips when there is no project logo', () => {
    const out = tmp();
    const result = withoutVips(tmp(), out, read(join(design, 'tokens.default.json')));

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.deepEqual(
      readFileSync(join(out, 'brand/public/assets/brand', MAIL_LOGO)),
      readFileSync(join(publicDir, 'assets/brand', MAIL_LOGO)),
    );
  });

  it('exits 0 for the checkout and 1 with the problem for a broken brand', () => {
    const ok = spawnSync(process.execPath, [join(here, 'build.mjs'), '--out', tmp()], {
      encoding: 'utf8',
    });

    assert.equal(ok.status, 0, ok.stderr);

    const designCopy = tmp();

    writeFileSync(join(designCopy, 'tokens.json'), JSON.stringify(secondBrand()));

    const broken = spawnSync(
      process.execPath,
      [join(here, 'build.mjs'), '--design', designCopy, '--brand', tmp(), '--out', tmp()],
      { encoding: 'utf8' },
    );

    assert.equal(broken.status, 1);
    assert.match(broken.stderr, /Inter Variable" is not self-hosted/);
  });
});

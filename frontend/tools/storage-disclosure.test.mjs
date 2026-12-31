import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { it } from 'node:test';
import { URL } from 'node:url';

import {
  LOCALES,
  assertDisclosure,
  backendInventory,
  checkShippedDisclosure,
  frontendInventory,
  normalizeKey,
} from './storage-disclosure.mjs';

const sources = text => new Map([[resolve('libs/storage.ts'), text]]);
const table = keys =>
  keys.map(key => `| \`${key}\` | Local storage; chosen by visitors | Until cleared |`).join('\n');
const templates = keys => new Map(LOCALES.map(locale => [locale, table(keys)]));

it('discloses exactly the production inventory in all seven shipped templates and the operator guide', () => {
  assert.ok(checkShippedDisclosure().size > 0);
});

it('keeps storage type, audience/trigger, purpose and lifetime in compact cells in every language', () => {
  const localStorage = [
    'Local storage',
    'Lokaler Speicher',
    'Stockage local',
    'Almacenamiento local',
    'Memoria locale',
    'Lokale opslag',
    'Pamięć lokalna',
  ];
  for (const locale of LOCALES) {
    const text = readFileSync(
      new URL(`../../content/legal/${locale}/privacy.md`, import.meta.url),
      'utf8',
    ).replace(/<!--[\s\S]*?-->/g, '');
    const rows = [...text.matchAll(/^\|\s*`([^`]+)`\s*\|([^|]+)\|([^|]+)\|$/gm)];
    assert.ok(rows.length > 0, locale);
    for (const [, key, context, lifetime] of rows) {
      const [type, audienceAndTrigger, purpose] = context.split(';').map(value => value.trim());
      assert.ok(
        type === 'Cookie' || localStorage.includes(type),
        `${locale}: ${key}: storage type`,
      );
      assert.ok(audienceAndTrigger?.length > 0, `${locale}: ${key}: audience and trigger`);
      assert.ok(purpose?.length > 0, `${locale}: ${key}: purpose`);
      assert.ok(lifetime.trim().length > 0, `${locale}: ${key}: lifetime`);
    }
  }
});

it('uses the prescribed deliberate-choice notice copy with a translation in every language', () => {
  const texts = LOCALES.map(
    locale =>
      JSON.parse(
        readFileSync(new URL(`../libs/core/i18n/${locale}/core.json`, import.meta.url), 'utf8'),
      ).consent.necessaryText,
  );
  assert.equal(
    texts[LOCALES.indexOf('en')],
    'Sign-in uses session cookies. Your appearance and language choices set cookies.',
  );
  for (const text of texts) assert.ok(typeof text === 'string' && text.trim().length > 0);
  assert.equal(new Set(texts).size, LOCALES.length);
});

it('rejects an implementation-only key, including a key without the bx prefix', () => {
  const keys = frontendInventory(
    sources(
      `const KEY = 'new_preference'; const UNUSED = 'not_written'; localStorage.setItem(KEY, 'grid');`,
    ),
  );
  assert.deepEqual([...keys], ['new_preference']);
  assert.throws(() => assertDisclosure(keys, templates([])), /de: undocumented \[new_preference\]/);
});

it('rejects an obsolete template-only row independently in each language', () => {
  for (const locale of LOCALES) {
    const translated = templates([]);
    translated.set(locale, table(['obsolete']));
    assert.throws(
      () => assertDisclosure(new Set(), translated),
      new RegExp(`${locale}:.*obsolete \\[obsolete\\]`),
    );
  }
});

it('rejects a single deficient translation independently in each language', () => {
  for (const locale of LOCALES) {
    const translated = templates(['bx_choice']);
    translated.set(locale, '');
    assert.throws(
      () => assertDisclosure(new Set(['bx_choice']), translated),
      new RegExp(`${locale}: undocumented \\[bx_choice\\]`),
    );
  }
});

it('rejects obsolete plain-text rows and duplicate names inside the storage table', () => {
  for (const extra of ['| obsolete | Cookie | Session |', '| `bx_choice` | Cookie | Session |']) {
    const text =
      '| Name | Purpose | Lifetime |\n|---|---|---|\n' + table(['bx_choice']) + '\n' + extra;
    assert.throws(
      () => assertDisclosure(new Set(['bx_choice']), new Map([['en', text]])),
      /obsolete \[obsolete\]|duplicate \[bx_choice\]/,
    );
  }
});

it('resolves imported constants, private key methods and dynamic account/list suffixes', () => {
  const files = sources(`
    import { KEY } from './keys';
    class Preferences {
      key(account: string, list: string): string {
        return list === 'media' ? \`bx_media_page_size:\${account}\` : \`bx_admin_list_page_size:\${encodeURIComponent(list)}:\${encodeURIComponent(account)}\`;
      }
      write(account: string, list: string): void {
        localStorage.setItem(this.key(account, list), '25');
        localStorage.setItem(KEY, 'en');
        localStorage.setItem(\`bx_admin_hints:\${account}\`, '[]');
      }
    }
  `);
  files.set(resolve('libs/keys.ts'), `export const KEY = 'bx_admin_lang';`);
  assert.deepEqual([...frontendInventory(files)].sort(), [
    'bx_admin_hints:*',
    'bx_admin_lang',
    'bx_admin_list_page_size:*',
    'bx_media_page_size:*',
  ]);
  assert.equal(
    normalizeKey('bx_admin_list_page_size:mail-outbox:account%3Aid'),
    'bx_admin_list_page_size:*',
  );
});

it('resolves cookie serializers and their callers, and detects newly written cookie names', () => {
  const keys = frontendInventory(
    sources(`
    const COOKIE = 'bx_choice';
    function cookie(name: string): string { return \`\${name}=dark; Path=/\`; }
    class Preferences {
      write(value: string): void { document.cookie = value; }
      choose(): void { this.write(cookie(COOKIE)); }
    }
    document.cookie = cookie('another_cookie');
  `),
  );
  assert.deepEqual([...keys].sort(), ['another_cookie', 'bx_choice']);
});

it('fails visibly for unresolved and aliased writers instead of silently omitting them', () => {
  for (const text of [
    'localStorage.setItem(unknownKey(), "value");',
    'document.cookie = unknownCookie();',
    'localStorage["setItem"]("new_key", "value");',
    'const write = localStorage.setItem;',
    'localStorage.new_key = "value";',
    'document["cookie"] = "new_cookie=value";',
    'cookieStore.set("new_cookie", "value");',
    'response.cookie("new_cookie", "value");',
  ])
    assert.throws(() => frontendInventory(sources(text)), /Unrecognized storage/);
});

it('excludes test fixtures, test helpers and fake API implementations explicitly', () => {
  const files = new Map([
    ['libs/example.spec.ts', 'document.cookie = unknown();'],
    ['libs/core/testing/helper.ts', 'localStorage.setItem(unknown(), "value");'],
    ['libs/core/api/fake/fake-auth.ts', 'sessionStorage.setItem("bx_fake_admin_session", "id");'],
    ['apps/admin/src/app/api.providers.fake.ts', 'document.cookie = unknown();'],
    ['libs/example-fixture.ts', 'document.cookie = unknown();'],
  ]);
  assert.deepEqual([...frontendInventory(files)], []);
});

it('keeps the default cookie inventory and rejects unknown substitutions', () => {
  const names = value =>
    backendInventory(
      new Map([['framework.yaml', `framework:\n    session:\n        name: '${value}'`]]),
    );
  assert.deepEqual([...names('__Host-bx_session%app.cookie_suffix%')], ['__Host-bx_session']);
  assert.throws(() => names('__Host-bx_session%other%'));
});

it('derives Symfony session aliases, remembered cookies and custom PHP cookie names', () => {
  const keys = backendInventory(
    new Map([
      [
        'framework.yaml',
        'framework:\n    session:\n        name: __Host-bx_session\nwhen@dev:\n    framework:\n        session:\n            name: bx_session',
      ],
      ['security.yaml', 'security:\n    remember_me:\n        name: __Host-bx_remember'],
      [
        'Remember.php',
        `<?php class Remember { const string COOKIE = '__Host-bx_remember'; public function write() { return new \\Symfony\\Component\\HttpFoundation\\Cookie(self::COOKIE, 'value'); } }`,
      ],
    ]),
  );
  assert.deepEqual([...keys].sort(), ['__Host-bx_remember', '__Host-bx_session', 'bx_session']);
  // The cookie of an area with a storage factory of its own is named in a parameter, with its `dev` alias.
  const area = backendInventory(
    new Map([
      [
        'framework.yaml',
        "parameters:\n    app.customer_session.cookie: __Host-bx_customer # the customer area\nframework:\n    secret: x\nwhen@dev:\n    parameters:\n        app.customer_session.cookie: 'bx_customer'\n        app.customer_session.lifetime: 43200",
      ],
    ]),
  );
  assert.deepEqual([...area].sort(), ['__Host-bx_customer', 'bx_customer']);
  // A writer with one instance per area: the default of the class and every name the wiring sets.
  const perArea = backendInventory(
    new Map([
      [
        'Remember.php',
        `<?php class Remember { const string COOKIE = '__Host-bx_remember'; public function __construct(private string $cookie = self::COOKIE, private ?string $path = null) {} public function write() { return new \\Symfony\\Component\\HttpFoundation\\Cookie($this->cookie, 'value'); } }`,
      ],
      [
        'services.yaml',
        'services:\n    app.customer_remember_me:\n        arguments:\n            $cookie: __Host-bx_customer_remember # the customer area',
      ],
    ]),
  );
  assert.deepEqual([...perArea].sort(), ['__Host-bx_customer_remember', '__Host-bx_remember']);
  assert.throws(
    () => backendInventory(new Map([['New.php', '<?php setcookie($unknown, "value");']])),
    /Unrecognized PHP cookie writer/,
  );
  // A name from a property is no inventory: without the constant default nobody can say what is written.
  for (const writer of [
    '<?php class A { public function __construct(private string $cookie) {} function w() { return new Cookie($this->cookie, "v"); } }',
    '<?php class B { const string COOKIE = "x"; public function __construct(private string $name = self::COOKIE) {} function w() { return new Cookie($this->name, "v"); } }',
  ]) {
    assert.throws(
      () => backendInventory(new Map([['New.php', writer]])),
      /Unrecognized PHP cookie writer/,
    );
  }
});

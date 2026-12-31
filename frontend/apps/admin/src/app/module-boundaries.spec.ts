import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { MODULE_HOMES } from '../../../../libs/core/module-homes';

const ids = MODULE_HOMES.flatMap(home => [home.id, home.manifestId, home.nested?.id]).filter(
  Boolean,
);
const literal = "['\x22\x60](?:" + ids.join('|') + ")['\x22\x60]";
const subject = String.raw`\b(?:id|module|moduleId|provider|source)(?:\(\))?`;
const comparison = String.raw`\s*[!=]==?\s*`;
const branch = new RegExp(
  [
    subject + comparison + literal,
    literal + comparison + String.raw`(?:\w+\??\.)*` + subject,
    String.raw`\b(?:active|publicModuleActive|case)\b[\s(]*` + literal,
    String.raw`\[[^\]]*` + literal + String.raw`[^\]]*\]\.includes\(\s*(?:\w+\??\.)*` + subject,
  ].join('|'),
);

it.each([
  "id === 'blog'",
  "'comments' !== page.module",
  "modules.active('contact')",
  "['customers'].includes(row.id)",
  "case 'statistics':",
])('detects a shared module branch in %s', source => {
  expect(branch.test(source)).toBe(true);
});

it('keeps module decisions in descriptors and out of shared admin code', () => {
  const root = join(__dirname, '../../../../libs/core/features');
  const files = [join(__dirname, 'app.routes.ts')];
  for (const folder of [
    'admin-layout',
    'admin-shared',
    'admin-settings',
    '../contexts/website/admin/settings-index',
  ]) {
    const dir = join(root, folder);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (/\.(html|ts)$/.test(name) && !name.endsWith('.spec.ts')) files.push(join(dir, name));
    }
  }
  const hits = files.flatMap(file => {
    const match = branch.exec(readFileSync(file, 'utf8'));
    return match ? [relative(root, file) + ' ' + match[0]] : [];
  });
  expect(hits).toEqual([]);
});

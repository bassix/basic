import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const workspace = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = join(workspace, 'bin', 'tests', 'no-admin-hint-measure.sh');
const features = 'libs/core/';

function check(files) {
  const cache = join(workspace, '.cache');
  mkdirSync(cache, { recursive: true });
  const root = mkdtempSync(join(cache, 'hint-measure-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(root, features, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    return spawnSync('bash', [script, root], { encoding: 'utf8' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('no-admin-hint-measure.sh', () => {
  it('passes on the real workspace', () => {
    const result = spawnSync('bash', [script], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  });

  it('allows form and component width caps', () => {
    const result = check({
      'features/admin-new/form.scss': '.form { @apply max-w-240; }',
      'pages-default/styleguide/forms.scss': '.frame { @apply max-w-page-column; }',
    });
    assert.equal(result.status, 0, result.stderr);
  });

  it('lets a build-out restore the reading measure in libs/project', () => {
    const cache = join(workspace, '.cache');
    mkdirSync(cache, { recursive: true });
    const root = mkdtempSync(join(cache, 'hint-measure-'));
    try {
      mkdirSync(join(root, features, 'features', 'admin-new'), { recursive: true });
      mkdirSync(join(root, 'libs/project/pages'), { recursive: true });
      writeFileSync(join(root, 'libs/project/pages/page.scss'), 'p { @apply max-w-measure; }');
      const result = spawnSync('bash', [script, root], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps the reading measure of blog and news articles', () => {
    const result = check({
      'features/admin-new/form.scss': '.form { color: red; }',
      'components/rich-text/rich-text.scss': '[data-article-measure] & { @apply max-w-measure; }',
      'components/page-head/page-head.scss': '.lead { @apply max-w-measure; }',
    });
    assert.equal(result.status, 0, result.stderr);
  });

  it('rejects reading caps in all website, admin and style guide sources without exceptions', () => {
    const files = {
      'contexts/contact/admin/admin-contact-detail/admin-contact-detail.scss':
        '.message { @apply max-w-reading; }',
      'features/admin-legal/markdown-editor.ts': "styles: '.preview { @apply max-w-measure; }'",
      'contexts/newsletter/admin/newsletter-campaign-editor.scss':
        '.editor { @apply max-w-reading; }',
      'features/admin-operator/operator-preview.scss': 'bx-rich-text { @apply max-w-measure; }',
      'features/admin-new/hint.html': '<p class="max-w-reading">Hint</p>',
      'pages-default/styleguide/principles.scss': 'ol { @apply max-w-reading; }',
      'pages-default/styleguide/demo.ts': "styles: '.lead { @apply max-w-measure; }'",
      'pages-default/styleguide/demo.html': '<p class="max-w-measure">Text</p>',
      'components/empty-state/empty-state.scss': 'p { @apply max-w-reading; }',
      'templates/sections/content-section.scss': 'p { @apply max-w-measure; }',
      'pages-default/start/start-page.scss': 'p { @apply max-w-statement-text; }',
    };
    const result = check(files);
    assert.equal(result.status, 1);
    for (const file of Object.keys(files)) {
      assert.ok(result.stderr.includes(file + ':1:'), result.stderr);
    }
  });
});

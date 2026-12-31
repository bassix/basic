import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { it } from 'node:test';
import { pathToFileURL } from 'node:url';

import { ESLint } from 'eslint';
import ts from 'typescript';
import tseslint from 'typescript-eslint';

const root = dirname(import.meta.dirname);
const contexts = join(root, 'libs/core/contexts');

it('limits context imports to published names and exact existing exceptions', async () => {
  const eslint = new ESLint({ cwd: root, overrideConfig: [tseslint.configs.disableTypeChecked] });
  async function violations(file, ...lines) {
    // Keep fixtures out of the source tree while other tests scan it.
    const filePath = join(contexts, 'fixture', file);
    const [result] = await eslint.lintText(lines.join('\n'), { filePath });
    assert.equal(result.fatalErrorCount, 0);
    return result.messages
      .filter(message => message.ruleId === 'basic/context-zone')
      .map(message => [message.line, message.messageId]);
  }
  assert.deepEqual(
    await violations(
      'allowed.ts',
      "import { AdminSession as Session } from '@basic/contexts/accounts/admin/auth';",
      "import type { MailState } from '@basic/contexts/email';",
      "export { Comments } from '@basic/contexts/comments';",
      "import { BlockEditor, blockPayload, BlogBodyEditor } from '@basic/contexts/content/blocks';",
      "export type { PageDetail as BlogDetail } from '@basic/contexts/content/api';",
      "import { type MediaAsset, MediaPicker } from '@basic/contexts/media';",
      "import { LanguageStrip, PublishDialog, blogSlug } from '@basic/contexts/content/publication';",
      "import { AccountConfirm, loadAccountDetails } from '@basic/contexts/accounts/forms';",
      "import { LinkMemory, focusResult } from '@basic/contexts/accounts/forms';",
      "import type { StaffAccount, SetPasswordRequest } from '@basic/contexts/accounts/api';",
      "import { EmailConfirmFlow } from '@basic/contexts/accounts/confirmation';",
      "import { ProfileEditing } from '@basic/contexts/accounts/session';",
      "import { PasswordConfirmation, SignedInDevices } from '@basic/contexts/accounts/shared';",
      "import { Local } from './private';",
      "import { Internal } from '.';",
    ),
    [],
  );
  const forbidden = [
    "import { PostCommentSettings } from '@basic/contexts/comments/admin/post-comment-settings/post-comment-settings';",
    "import { SessionBroadcast } from '@basic/contexts/accounts/session';",
    "import { UsersAdminApi } from '@basic/contexts/accounts/api';",
    "import { LinkMemory } from '../accounts/shared/link-memory';",
    "import { AccountDetails, STAFF_PROFILE, CustomerConfirm } from '@basic/contexts/customers';",
    "import { AdminCommentsApi } from '@basic/contexts/comments/api';",
    "import { BlogAdminApi, BlogTaxonomyApi } from '@basic/contexts/blog/api';",
    "import { BlogBodyEditor } from '@basic/contexts/blog/body-editor';",
    "import { MediaPicker } from '@basic/contexts/media/admin/media';",
    "import { AdminMedia } from '@basic/contexts/media';",
    "import { tagSuggestions } from '@basic/contexts/content/publication';",
    "import { PublishDialog } from '../content/admin/publication/publish-dialog/publish-dialog';",
    "import { AdminLogin as AdminSession } from '@basic/contexts/accounts/admin/auth';",
    "import { PageDetail } from '../content/api/page-types';",
    "import { EditorPagesApi } from '@basic/contexts/content/api';",
    "import { BlockEditor } from '@basic/contexts/blog/editor';",
    "import { AdminSession } from '../accounts/admin/auth/admin-session';",
    "import * as auth from '@basic/contexts/accounts/admin/auth';",
    "export * from '../comments/index';",
    "void import('@basic/contexts/blog/editor');",
    "type Hidden = import('../content/blocks').BlockErrors;",
    "import { Fake } from '../media/api/fake/fake-media';",
  ];
  assert.deepEqual(
    await violations('blocked.spec.ts', ...forbidden),
    forbidden.map((_, index) => [index + 1, 'contract']),
  );
  assert.deepEqual(
    await violations(
      'api/fake/client.ts',
      "import { Fake } from '../../../media/api/fake/fake-media';",
      "import { MediaAsset } from '../../../media/api/admin/media';",
    ),
    [[2, 'contract']],
  );
  const [result] = await eslint.lintText(
    "import { ContentPlacements, Extra } from '@basic/contexts/content/admin/content';",
    { filePath: join(contexts, 'blog/admin/blog/admin-blog-editor.ts') },
  );
  assert.ok(result.messages.some(message => message.messageId === 'contract'));
  for (const file of ['post-comment-settings.ts', 'post-comment-settings.spec.ts']) {
    const filePath = join(contexts, 'content/admin/content-editor/post-comment-settings', file);
    const [settings] = await eslint.lintText(
      "import { AdminCommentsApi } from '@basic/contexts/comments/api';",
      { filePath },
    );
    assert.equal(settings.fatalErrorCount, 0);
    assert.ok(
      settings.messages.some(
        message => message.ruleId === 'basic/context-zone' && message.messageId === 'contract',
      ),
      file,
    );
  }
});

it('keeps optional module exports out of shared API barrels', async () => {
  // Optional homes carry a module policy, including Blog nested under Content.
  const optional = new Set();
  for (const file of globSync('*/descriptor.ts', { cwd: contexts })) {
    const { registration } = await import(pathToFileURL(join(contexts, file)).href);
    if (registration.module.policy) optional.add(registration.module.id);
  }

  const api = join(root, 'libs/core/api');
  const actual = [];
  for (const barrel of globSync('**/index.ts', { cwd: api })) {
    const file = join(api, barrel);
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
    for (const statement of source.statements) {
      if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier) continue;
      const path = statement.moduleSpecifier.text;
      const target = path.startsWith('@basic/')
        ? join(root, 'libs/core', path.slice('@basic/'.length))
        : join(dirname(file), path);
      const [id] = relative(contexts, target).split(sep);
      if (optional.has(id)) {
        actual.push(`${barrel.split(sep).join('/')}: ${statement.getText(source)}`);
      }
    }
  }

  assert.deepEqual(actual, []);
});

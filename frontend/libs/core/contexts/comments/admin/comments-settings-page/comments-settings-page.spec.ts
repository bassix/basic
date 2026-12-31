import { FAKE_ADMIN } from '@basic/api/fake';

import { host, renderSettings } from '../../../../testing/settings';

import { CommentsSettingsPage } from './comments-settings-page';

afterEach(() => localStorage.clear());

describe('CommentsSettingsPage', () => {
  it('keeps the Comments form separate from legal documents and the Contact preview', async () => {
    await renderSettings(CommentsSettingsPage, 'comments/settings', {
      account: { ...FAKE_ADMIN, modules: ['comments'] },
    });
    expect(host.querySelector('bx-comments-settings')).not.toBeNull();
    expect(host.querySelector('bx-admin-legal, bx-mail-preview, #settings-blog')).toBeNull();
  });
});

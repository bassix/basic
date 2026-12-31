import { FAKE_ADMIN } from '@basic/api/fake';

import { find } from '../../../../testing/dom';
import { host, renderSettings, submit, texts, update } from '../../../../testing/settings';

import { BlogSettings } from './blog-settings';

afterEach(() => localStorage.clear());

describe('BlogSettings', () => {
  it('offers both listing views and saves only Blog', async () => {
    const api = await renderSettings(BlogSettings, 'content/blog-settings', {
      account: { ...FAKE_ADMIN, modules: ['blog'] },
    });
    const patch = jest.spyOn(api, 'patch');
    expect(find(host, 'bx-module-settings-header').textContent).toContain('requires Content');
    expect(texts('bx-radio-group label')).toEqual(['Grid', 'List']);
    find<HTMLInputElement>(host, 'input[value="list"]').click();
    await update();
    await submit();
    expect(patch.mock.calls[0]?.slice(0, 3)).toEqual([
      'content',
      'blog',
      { blog: { view: 'list' } },
    ]);
  });
});

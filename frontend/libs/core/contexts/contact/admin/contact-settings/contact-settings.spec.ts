import { FAKE_ADMIN, FAKE_SETTINGS, FakeSettingsAdminApi } from '@basic/api/fake';
import { firstValueFrom, of } from 'rxjs';

import { find } from '../../../../testing/dom';
import {
  button,
  checkbox,
  control,
  host,
  renderSettings,
  submit,
  type,
  update,
} from '../../../../testing/settings';

import { ContactSettingsPage } from './contact-settings';

afterEach(() => localStorage.clear());

describe('ContactSettingsPage', () => {
  it('uses the Polish mail preview heading in the saved policy explanation', async () => {
    await renderSettings(ContactSettingsPage, 'contact/settings', { locale: 'pl' });
    const preview = find(host, '[aria-labelledby="mail-policy-preview"]');
    expect(find(preview, 'h2').textContent?.trim()).toBe('Podgląd wiadomości');
    expect(preview.textContent).toContain('Podgląd wiadomości korzysta z zapisanych zasad');
    expect(preview.textContent).toContain('z sekcji Właściciel strony');
  });

  it('saves only the focused dirty section and keeps the other draft guarded', async () => {
    const api = await renderSettings(ContactSettingsPage, 'contact/settings');
    const patch = jest.spyOn(api, 'patch');
    await type(control('Retention in days'), '21');
    checkbox('Send a confirmation to the sender').click();
    await update();
    expect(host.querySelectorAll('bx-section-nav [role="img"]')).toHaveLength(2);
    checkbox('Send a confirmation to the sender').dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }),
    );
    await update();
    expect(patch.mock.calls[0]?.[2]).toEqual({
      contact: { confirmation: true, notifyOperator: true },
    });
    expect((await firstValueFrom(api.get('content'))).legal.retentionDays).toBe(30);
    expect(control('Retention in days').value).toBe('21');
    expect(host.querySelectorAll('bx-section-nav [role="img"]')).toHaveLength(1);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    button('Discard').click();
    await update();
    expect(control('Retention in days').value).toBe('30');
  });
  it('keeps contact fields out of an inactive module', async () => {
    await renderSettings(ContactSettingsPage, 'contact/settings', {
      account: { ...FAKE_ADMIN, modules: [] },
    });
    expect(find(host, '[data-section="settings-contact"]').textContent).toContain(
      'Switch the module on',
    );
    expect(host.querySelector('[data-section="settings-contact"] bx-checkbox')).toBeNull();
    expect(
      host.querySelector('bx-module-settings-header, bx-section-footer, bx-mail-preview'),
    ).toBeNull();
  });

  it('has no blog overview choice any more and keeps the stored one out of the save (issue 968)', async () => {
    const api = await renderSettings(ContactSettingsPage, 'contact/settings');
    const save = jest.spyOn(api, 'save');

    expect(host.textContent).not.toContain('Blog overview');
    checkbox('Send a confirmation to the sender').click();
    await update();
    await submit();

    expect(save.mock.calls[0]?.[1]).not.toHaveProperty('blog');
  });

  it('saves the switches of its own area', async () => {
    jest.spyOn(FakeSettingsAdminApi.prototype, 'get').mockReturnValueOnce(
      of({
        ...FAKE_SETTINGS.content,
        cookieNotice: { enabled: true, texts: { en: 'Storage choices' }, locales: ['en'] },
        comments: { defaultOpen: false, customersOnly: true, notifyOperator: false },
      }),
    );
    const api = await renderSettings(ContactSettingsPage, 'contact/settings');
    const save = jest.spyOn(api, 'save');

    checkbox('Send a confirmation to the sender').click();
    await update();
    await submit();

    expect(save).toHaveBeenCalledWith('content', {
      cookieNotice: {
        enabled: true,
        texts: { en: 'Storage choices', de: '', fr: '', es: '', it: '', nl: '', pl: '' },
      },
      comments: { defaultOpen: false, customersOnly: true, notifyOperator: false },
      contact: { confirmation: true, notifyOperator: true },
      legal: { terms: false, showTemplateNotice: true, retentionDays: 30 },
    });
  });
});

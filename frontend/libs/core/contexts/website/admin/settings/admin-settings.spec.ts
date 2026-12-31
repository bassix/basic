import { HttpTestingController } from '@angular/common/http/testing';
import { getDebugNode, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type AdminMe,
  ApiClient,
  ApiError,
  type ContentSettings,
  type IdentitySettings,
  MediaApi,
  MUTATION_DEADLINE_MS,
} from '@basic/api';
import { FAKE_ADMIN, FAKE_MEDIA, FAKE_SETTINGS, FakeSettingsAdminApi } from '@basic/api/fake';
import { type ContrastPair, type TokenBase } from '@basic/basics';
import { ToastService } from '@basic/components';
import { type MediaAsset, type MediaPicker } from '@basic/contexts/media';
import { THEME_SOURCE } from '@basic/contexts/website/admin/site';
import { firstValueFrom, of, throwError } from 'rxjs';

import pairs from '../../../../../../../design/contrast-pairs.json';
import tokens from '../../../../../../../design/tokens.json';
import { expectLocalSubmit, find } from '../../../../testing/dom';
import {
  button,
  checkbox,
  control,
  detect,
  field,
  host,
  READER,
  renderSettings,
  submit,
  texts,
  type,
  update,
} from '../../../../testing/settings';
import { SettingsIndex } from '../settings-index/settings-index';

import { SettingsContent } from './settings-content';
import { PREVIEW_STYLE_ID, SettingsIdentity } from './settings-identity';
import { SettingsSecurity } from './settings-security';

afterEach(() => localStorage.clear());

const SOURCE = { base: tokens as unknown as TokenBase, pairs: pairs as ContrastPair[] };

/** A token file whose light on-primary role misses its contrast, so the resolver corrects it. */
function correcting(): typeof SOURCE {
  const base = JSON.parse(JSON.stringify(tokens)) as TokenBase;

  // pinned to the pair that misses its contrast, so a build-out with a dark primary role stays green (#1225)
  base.roles.light['primary'] = { palette: 'primary', tone: 40 };
  base.roles.light['on-primary'] = { palette: 'primary', tone: 80 };

  return { ...SOURCE, base };
}

async function render<T>(
  page: Type<T>,
  account: AdminMe = FAKE_ADMIN,
  source = SOURCE,
  path = 'website',
): Promise<FakeSettingsAdminApi> {
  return renderSettings(page, 'settings/' + path, {
    account,
    includeLegal: page === SettingsIndex,
    routes: [
      {
        path: 'settings',
        children: [
          { path: 'identity', component: SettingsIdentity },
          { path: 'security', component: SettingsSecurity },
          { path: 'content', component: SettingsContent },
        ],
      },
    ],
    providers: [{ provide: THEME_SOURCE, useValue: () => Promise.resolve(source) }],
  });
}

describe('SettingsIdentity', () => {
  it('keeps invalid picker selections, saves and reloads a public share key, and removes it through the draft', async () => {
    const api = await render(SettingsIdentity);
    const element = host.querySelector('bx-media-picker');
    if (!element) throw new Error('Picker is missing');
    expectLocalSubmit(element);
    const picker = getDebugNode(element)?.componentInstance as MediaPicker;
    const source = FAKE_MEDIA[0];
    if (!source) throw new Error('Media fixture is missing');
    const asset: MediaAsset = { ...source, key: 'og-default', releaseState: 'public' };
    const byKey = jest.spyOn(TestBed.inject(MediaApi), 'byKey').mockReturnValue(of(null));
    picker.selected.emit({ ...asset, key: null });
    await update();
    expect(byKey).not.toHaveBeenCalled();
    const image = field('Default share image');
    expect(image.textContent?.match(/Default share image/g)).toHaveLength(1);
    const hint = find(image, 'bx-admin-hint button');
    expect(hint.getAttribute('aria-label')).toBe('Default share image');
    expect(image.textContent).toContain('declared media key');
    picker.selected.emit(asset);
    await update();
    expect(field('Default share image').textContent).toContain('No default share image selected.');
    expect(field('Default share image').textContent).toContain('declared media key');
    byKey.mockReturnValue(
      of({
        key: 'og-default',
        alt: 'A public image',
        variants: [
          {
            url: '/media/' + asset.id + '/v2-' + 'b'.repeat(64) + '/1600.webp',
            width: 1600,
            height: 900,
            mime: 'image/webp',
          },
        ],
      }),
    );
    picker.selected.emit(asset);
    await update();
    expect(field('Default share image').textContent).toContain('og-default');
    expect(host.textContent).toContain('1 unsaved change');
    await submit();
    expect((await firstValueFrom(api.get('identity'))).defaultShareImage).toBe('og-default');
    button('Remove share image').click();
    await update();
    await submit();
    expect((await firstValueFrom(api.get('identity'))).defaultShareImage).toBeNull();
  });

  it('shows the stored share key without mutation controls or picker for a settings reader', async () => {
    await render(SettingsIdentity, READER);
    expect(host.querySelector('bx-media-picker')).toBeNull();
    expect(host.textContent).toContain('No default share image selected.');
    expect(host.textContent).not.toContain('Choose share image');
    expect(host.textContent).not.toContain('Remove share image');
  });

  it.each(['retry', 'reload'] as const)(
    'retains a pending settings draft and offers explicit %s after the deadline',
    async action => {
      const api = await render(SettingsIdentity);
      const client = TestBed.inject(ApiClient);
      const http = TestBed.inject(HttpTestingController);
      const save = jest
        .spyOn(api, 'save')
        .mockImplementation((_area, body) => client.put('/api/admin/settings/identity', body));
      const original = control('Site name').value;
      await type(control('Site name'), 'Pending settings draft');
      const saveButton = button('Save');
      jest.useFakeTimers();
      try {
        find<HTMLFormElement>(host, 'form').dispatchEvent(
          new Event('submit', { cancelable: true }),
        );
        await jest.advanceTimersByTimeAsync(0);
        detect();
        const pending = http.expectOne('/api/admin/settings/identity');
        expect(saveButton.getAttribute('aria-busy')).toBe('true');
        await jest.advanceTimersByTimeAsync(MUTATION_DEADLINE_MS);
        detect();
        expect(pending.cancelled).toBe(true);
      } finally {
        jest.useRealTimers();
      }
      await update();
      expect(save).toHaveBeenCalledTimes(1);
      expect(control('Site name').value).toBe('Pending settings draft');
      expect(saveButton.getAttribute('aria-busy')).toBeNull();
      expect(texts('bx-alert').join(' ')).toContain('The save outcome is unknown.');
      expect(texts('bx-alert').join(' ')).not.toContain('The settings could not be saved.');
      expect(button('Retry save').disabled).toBe(false);
      expect(button('Reload saved details').disabled).toBe(false);
      if (action === 'retry') {
        button('Retry save').click();
        await update();
        const retried = http.expectOne('/api/admin/settings/identity');
        expect(retried.request.body).toMatchObject({ siteName: 'Pending settings draft' });
        retried.flush(retried.request.body as IdentitySettings);
        await update();
        expect(save).toHaveBeenCalledTimes(2);
      } else {
        button('Reload saved details').click();
        await update();
        expect(control('Site name').value).toBe(original);
        expect(save).toHaveBeenCalledTimes(1);
      }
      expect(texts('bx-alert').join(' ')).not.toContain('The save outcome is unknown.');
      http.verify();
    },
  );

  it('links activation to Modules and omits registration while the module is off', async () => {
    const api = await render(SettingsIdentity);
    expect(host.querySelector('bx-customer-module-switch')).toBeNull();
    expect(host.querySelector('input[type="radio"][value="open"]')).toBeNull();
    const save = jest.spyOn(api, 'save');
    await type(control('Site name'), 'Changed');
    await submit();
    expect(save.mock.calls[0]?.[1]).not.toHaveProperty('registration');
  });

  it('shows the stored identity and keeps the default language active', async () => {
    await render(SettingsIdentity);

    expect(control('Site name').value).toBe('Demo site');
    const languages = checkbox('English').closest('fieldset');
    expect(languages?.textContent).toContain('which languages subscribers can choose');
    expect(languages?.textContent).toContain(
      'The languages of the public website are set when the website is built.',
    );
    expect(checkbox('English').disabled).toBe(true);
    expect(checkbox('English').checked).toBe(true);
    expect(checkbox('Deutsch').disabled).toBe(false);
    const select = find<HTMLSelectElement>(field('Default language'), 'select');

    expect(Array.from(select.options).map(option => option.value)).toEqual(['en', 'de']);
  });

  it('shows the active logo, named after the stored site, next to the project configuration hint', async () => {
    await render(SettingsIdentity);
    const logo = find(host, '.logo');

    expect(find(logo, 'bx-logo svg').getAttribute('aria-label')).toBe('Acme Studio');
    expect(find(logo, '.note').textContent).toContain('configured in the project');
    find<HTMLButtonElement>(field('Default share image'), 'bx-admin-hint button').click();
    await update();
    expect(field('Default share image').textContent).toContain('og-default');
  });

  it('adds a language and offers it as default; the new default cannot be switched off', async () => {
    await render(SettingsIdentity);
    checkbox('Polski').click();
    await update();
    await type(control('Default language'), 'pl');
    expect(find(host, 'bx-section-nav [role="img"]').getAttribute('aria-label')).toBe(
      '2 unsaved changes',
    );

    expect(checkbox('Polski').disabled).toBe(true);
    expect(checkbox('English').disabled).toBe(false);
  });

  it('previews a primary colour for light and dark without saving', async () => {
    const api = await render(SettingsIdentity, FAKE_ADMIN, SOURCE, 'design');
    const save = jest.spyOn(api, 'save');
    const style = (): string => document.getElementById(PREVIEW_STYLE_ID)?.textContent ?? '';
    const before = style();

    await type(control('Primary colour'), '#0f766e');

    expect(style()).not.toBe(before);
    expect(style()).toContain('[data-settings-preview="light"]');
    expect(style()).toContain('[data-settings-preview="dark"]');
    expect(host.querySelectorAll('[data-settings-preview]').length).toBe(2);
    // Logo sizing uses host custom properties; the colour preview still uses its nonce stylesheet.
    expect(host.querySelectorAll('[style]:not(bx-logo)')).toHaveLength(0);
    expect(save).not.toHaveBeenCalled();
  });

  it('states the contrast of every seed in words, per scheme', async () => {
    await render(SettingsIdentity, FAKE_ADMIN, SOURCE, 'design');

    expect(texts('.contrasts li')).toHaveLength(6);
    expect(texts('.contrasts li')[0]).toMatch(
      /^Primary colour on the page: contrast \d+\.\d\d:1, (passes|fails) AA/,
    );
  });

  it('shows a visible note per corrected role with the contrast before and after (AK-32-02)', async () => {
    await render(SettingsIdentity, FAKE_ADMIN, correcting(), 'design');
    await type(control('Primary colour'), '#0f766e');
    await new Promise(resolve => setTimeout(resolve, 50));
    await update();

    const [note = ''] = texts('.corrections li');
    const [, before, after] = /from (\S+):1 to (\S+):1$/.exec(note)?.map(Number) ?? [];

    expect(note).toMatch(
      /^on-primary \(Preview light\): on-primary on primary from \d+\.\d\d:1 to \d+\.\d\d:1$/,
    );
    expect(before).toBeLessThan(4.5);
    expect(after).toBeGreaterThanOrEqual(4.5);
    expect(texts('bx-alert .title')).toContain('Information: Contrast corrected automatically');
  });

  it('says so when no role needed a correction', async () => {
    await render(SettingsIdentity, FAKE_ADMIN, SOURCE, 'design');

    expect(texts('.note')).toContain(
      'No contrast correction needed: every role reaches its contrast with these colours.',
    );
  });

  it('shows server violations of the languages, the default language and the typeface', async () => {
    const api = await render(SettingsIdentity);

    jest.spyOn(api, 'save').mockImplementationOnce(() => {
      throw new ApiError(422, {
        violations: [
          { field: 'locales', code: 'invalid' },
          { field: 'defaultLocale', code: 'invalid' },
        ],
      });
    });
    await submit();

    expect(texts('fieldset [role="alert"]')).toEqual(['This value is not valid.']);
    expect(field('Default language').textContent).toContain('This value is not valid.');
    TestBed.resetTestingModule();
    const design = await render(SettingsIdentity, FAKE_ADMIN, SOURCE, 'design');
    jest
      .spyOn(design, 'save')
      .mockReturnValueOnce(
        throwError(
          () => new ApiError(422, { violations: [{ field: 'theme.fontPreset', code: 'invalid' }] }),
        ),
      );
    await submit();
    expect(field('Typeface').textContent).toContain('This value is not valid.');
  });

  it('adds no general sentence to a refusal whose cause the notice of the page names', async () => {
    const api = await render(SettingsIdentity);
    const refuse = async (explanation?: string): Promise<string> => {
      jest
        .spyOn(api, 'save')
        .mockReturnValueOnce(
          throwError(() => new ApiError(503, { code: 'storage_busy', explanation })),
        );
      await submit();
      return texts('bx-alert').join(' ');
    };
    await type(control('Site name'), 'Draft kept');
    expect(await refuse('media.error.storageBusy')).toBe('');
    expect(await refuse()).toContain('The settings could not be saved.');
    expect(control('Site name').value).toBe('Draft kept');
  });

  it('puts server violations on their fields and toasts a success', async () => {
    const api = await render(SettingsIdentity, FAKE_ADMIN, SOURCE, 'design');
    const toast = jest.spyOn(TestBed.inject(ToastService), 'show');

    jest.spyOn(api, 'save').mockImplementationOnce(() => {
      throw new ApiError(422, {
        violations: [{ field: 'theme.seeds.secondary', code: 'invalid' }],
      });
    });
    await submit();

    expect(field('Secondary colour').textContent).toContain('This value is not valid.');

    // the server's violation stays until its field changes
    await type(control('Secondary colour'), '#1d4ed8');

    await submit();

    expect(toast).toHaveBeenCalledWith('The settings were saved.', {
      kind: 'success',
      snackbar: true,
    });
    expect((await firstValueFrom(api.get('identity'))).theme.seeds.secondary).toBe('#1d4ed8');
    TestBed.resetTestingModule();
    const website = await render(SettingsIdentity);
    await type(control('Site name'), 'New name');
    await submit();
    expect(await firstValueFrom(website.get('identity'))).toMatchObject({ siteName: 'New name' });
  });

  it('is read-only without settings.identity.write', async () => {
    await render(SettingsIdentity, READER);
    // an alert that appears in the browser shows its text one frame later
    await new Promise(resolve => setTimeout(resolve, 50));
    await update();

    expect(texts('bx-alert .title')).toContain(
      'Information: You can view these settings but not change them.',
    );
    expect(control('Site name').readOnly).toBe(true);
    expect(checkbox('Show the account icon in the website header').disabled).toBe(true);
    expect(host.querySelector('button[type="submit"], bx-section-footer')).toBeNull();
  });
});

describe('SettingsSecurity', () => {
  it('shows the signed-in account’s remembered devices beside the duration setting', async () => {
    await render(SettingsSecurity, FAKE_ADMIN, SOURCE, 'security');
    const http = TestBed.inject(HttpTestingController);
    const date = '2026-01-01T12:00:00Z';
    http
      .expectOne(request => request.url === '/api/me/devices')
      .flush({
        items: [
          {
            id: 'current',
            label: 'My browser',
            createdAt: date,
            lastUsedAt: date,
            rememberedUntil: '2026-01-15T12:00:00Z',
            current: true,
          },
        ],
        total: 1,
        page: 1,
        pages: 1,
      });
    await update();
    expect(texts('bx-section-nav a')).toEqual(['Stay signed in', 'Signed-in devices']);
    const devices = find(host, '#settings-sessions');
    expect(devices.textContent).toContain('My browser');
    expect(devices.textContent).toContain('Remembered until:');
  });

  it('adds and removes spam words as chips and refuses a word over 100 characters', async () => {
    await render(SettingsSecurity, FAKE_ADMIN, SOURCE, 'form-protection');
    expect(host.querySelector('bx-signed-in-devices')).toBeNull();
    await type(control('New spam word'), 'x'.repeat(101));
    button('Add').click();
    await update();

    expect(field('New spam word').textContent).toContain('This is too long.');

    await type(control('New spam word'), 'lottery');
    button('Add').click();
    await update();

    expect(texts('bx-chip .label')).toEqual(['casino', 'lottery']);

    button('Remove casino').click();
    await update();

    expect(texts('bx-chip .label')).toEqual(['lottery']);
  });

  it('refuses a case-folded duplicate and keeps non-breaking spaces as the server does', async () => {
    await render(SettingsSecurity, FAKE_ADMIN, SOURCE, 'form-protection');
    await type(control('New spam word'), 'CASINO');
    button('Add').click();
    await update();

    expect(field('New spam word').textContent).toContain('already in the list');

    await type(control('New spam word'), '\u00a0');
    button('Add').click();
    await update();

    expect(texts('bx-chip .label')).toHaveLength(2);
  });

  it('shows server violations of the challenge and the word list on their fields', async () => {
    const api = await render(SettingsSecurity, FAKE_ADMIN, SOURCE, 'form-protection');

    jest.spyOn(api, 'save').mockImplementationOnce(() => {
      throw new ApiError(422, {
        violations: [
          { field: 'antispam.challenge', code: 'invalid' },
          { field: 'antispam.spamWords.0', code: 'too_long' },
        ],
      });
    });
    await submit();

    expect(find(host, 'bx-radio-group').closest('bx-form-field')?.textContent).toContain(
      'This value is not valid.',
    );
    expect(texts('.words [role="alert"]')).toEqual(['This is too long.']);
  });

  it('accepts budgets as positive whole numbers only and offers the challenge off, contact or all', async () => {
    const api = await render(SettingsSecurity, FAKE_ADMIN, SOURCE, 'form-protection');
    const save = jest.spyOn(api, 'save');

    expect(texts('bx-radio-group label')).toEqual(['Off', 'On the contact form', 'On all forms']);

    await type(control('Accepted requests per hour'), '0');
    await submit();

    expect(save).not.toHaveBeenCalled();
    expect(field('Accepted requests per hour').textContent).toContain('This value is not valid.');

    await type(control('Accepted requests per hour'), '1000001');

    expect(field('Accepted requests per hour').textContent).toContain('This number is too large.');
  });

  it('leads to E-mail for the mail limit and never sends it along with the other budgets', async () => {
    const api = await render(SettingsSecurity, FAKE_ADMIN, SOURCE, 'form-protection');
    const patch = jest.spyOn(api, 'patch');

    expect(() => control('Sent mails per hour')).toThrow('no field labelled');
    expect(find(host, '[data-section="settings-budgets"] a[href]').getAttribute('href')).toBe(
      '/email/settings#mail-limit',
    );

    await type(control('Waiting mails at most'), '300');
    await submit();

    expect(patch.mock.calls[0]?.[2]).toEqual({
      antispam: { budgets: { intakePerHour: 50, queueMax: 300 } },
    });
  });
});

describe('SettingsContent', () => {
  it('starts the notice off, edits active languages with their fallback copy, and saves only the editable fields', async () => {
    const api = await render(SettingsContent);
    const save = jest.spyOn(api, 'save');
    const notice = checkbox('Show cookie notice');
    expect(notice.checked).toBe(false);
    expect(host.querySelector('#settings-cookie-notice bx-textarea')).toBeNull();
    notice.click();
    await update();
    const english = control('Text in English (optional)');
    const german = control('Text in Deutsch (optional)');
    expect(english.placeholder).toContain('External videos load only if you agree.');
    expect(german.placeholder).toContain('mit Ihrer Zustimmung');
    expect(english.maxLength).toBe(400);
    expect(english.tagName).toBe('TEXTAREA');
    expect(field('Text in English (optional)').textContent).toContain('0 of 400 characters');
    await type(english, 'Custom notice');
    expect(field('Text in English (optional)').textContent).toContain('13 of 400 characters');
    expect(save).not.toHaveBeenCalled();
    await submit();
    expect(save.mock.calls[0]?.[1]).toMatchObject({
      cookieNotice: { enabled: true, texts: { en: 'Custom notice' } },
    });
    expect(
      (save.mock.calls[0]?.[1] as ContentSettings | undefined)?.cookieNotice,
    ).not.toHaveProperty('customPrivacy');
    expect(
      (save.mock.calls[0]?.[1] as ContentSettings | undefined)?.cookieNotice,
    ).not.toHaveProperty('locales');
    await type(control('Text in English (optional)'), 'a'.repeat(401));
    await submit();
    expect(save).toHaveBeenCalledTimes(1);
    expect(field('Text in English (optional)').textContent).toContain('This is too long.');
  });

  it('shows the custom privacy warning and follows content write permission for the notice', async () => {
    const original = jest.spyOn(FakeSettingsAdminApi.prototype, 'get').mockReturnValue(
      of({
        ...FAKE_SETTINGS.content,
        cookieNotice: { enabled: true, texts: {}, locales: ['en'], customPrivacy: true },
      }),
    );
    try {
      await render(SettingsContent, READER);
      expect(checkbox('Show cookie notice').disabled).toBe(true);
      expect(control('Text in English (optional)').readOnly).toBe(true);
      expect(host.textContent).toContain('The privacy text is customized.');
      expect(host.querySelector('button[type="submit"], bx-section-footer')).toBeNull();
    } finally {
      original.mockRestore();
    }
  });

  it('switches the terms on while a terms document exists, and never sends the availability', async () => {
    const api = await render(SettingsContent);
    const save = jest.spyOn(api, 'save');
    const patch = jest.spyOn(api, 'patch');
    const terms = checkbox('Show terms and conditions');

    expect(terms.disabled).toBe(false);
    expect(host.textContent).not.toContain('There is no terms document');

    terms.click();
    await update();
    await submit();
    expect(patch.mock.calls[0]?.[2]).toEqual({ legal: { terms: true, showTemplateNotice: true } });

    expect(save).toHaveBeenCalledWith('content', {
      cookieNotice: {
        enabled: false,
        texts: { en: '', de: '', fr: '', es: '', it: '', nl: '', pl: '' },
      },
      comments: { defaultOpen: true, customersOnly: false, notifyOperator: true },
      contact: { confirmation: false, notifyOperator: true },
      legal: { terms: true, showTemplateNotice: true, retentionDays: 30 },
    });
  });

  describe('without a terms document for the default language', () => {
    const missing = (terms: boolean) =>
      jest.spyOn(FakeSettingsAdminApi.prototype, 'get').mockReturnValue(
        of({
          ...FAKE_SETTINGS.content,
          legal: { ...FAKE_SETTINGS.content.legal, terms, termsAvailable: false },
        }),
      );

    afterEach(() => jest.restoreAllMocks());

    it('disables the terms switch and says why', async () => {
      missing(false);
      await render(SettingsContent);

      expect(checkbox('Show terms and conditions').disabled).toBe(true);
      expect(texts('.note')).toContain(
        'There is no terms document for the default language yet, so the terms cannot be switched on.',
      );
    });

    it('still lets a switch that is on be turned off', async () => {
      missing(true);
      const api = await render(SettingsContent);
      const save = jest.spyOn(api, 'save');
      const terms = checkbox('Show terms and conditions');

      expect([terms.disabled, terms.checked]).toEqual([false, true]);
      expect(host.textContent).not.toContain('There is no terms document');

      terms.click();
      await update();

      // unsaved, it can still be turned back on
      expect(checkbox('Show terms and conditions').disabled).toBe(false);
      await submit();

      expect(save).toHaveBeenCalledWith('content', {
        cookieNotice: {
          enabled: false,
          texts: { en: '', de: '', fr: '', es: '', it: '', nl: '', pl: '' },
        },
        comments: { defaultOpen: true, customersOnly: false, notifyOperator: true },
        contact: { confirmation: false, notifyOperator: true },
        legal: { terms: false, showTemplateNotice: true, retentionDays: 30 },
      });
    });
  });
});

it('indexes the platform and flags only stale drafts and inactive module destinations', async () => {
  await render(SettingsIndex);
  expect(host.textContent).toContain('Accounts');
  expect(texts('.tiles h3')).toEqual([
    'Website',
    'Design',
    'Legal and privacy',
    'Form protection',
    'Security',
  ]);
  expect(texts('bx-table th[scope="col"]')).toContain('Open');
  expect(texts('bx-table .cards dt')).not.toContain('Open');
  expect(texts('bx-table .cards bx-button')).toContain('Open');
  expect(texts('h2:not([aria-hidden="true"])')).not.toContain('Module settings');
  expect(host.querySelector('bx-table [role="region"]')).toBeNull();
  expect(texts('bx-table caption')).toEqual(['Module settings']);
  expect(find(host, 'bx-table .cards').getAttribute('aria-label')).toBe('Module settings');
  expect(host.textContent).toContain('1 to review');
  expect(host.textContent).toContain('Switch the module on');
  expect(host.textContent).toContain('Always on');
  expect(host.textContent).toContain('Not verified');
});

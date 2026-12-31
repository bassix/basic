import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MailPreviewsApi, SiteApi } from '@basic/api';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTranslocoScope } from '@jsverse/transloco';
import { of, Subject, throwError } from 'rxjs';

import { EMAIL_TOKENS } from '../../../templates/shells';
import { find } from '../../../testing/dom';
import { settle as settleFixture } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { MAIL_OCCASIONS, previewDocument } from '../mail-previews/mail-previews';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';
import { Swatch } from '../swatch/swatch';

import { StyleguideShellsEmail } from './styleguide-shells-email';

@Component({
  imports: [StyleguideShellsEmail],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-shells-email />',
})
class Host {}

const api = {
  list: jest.fn(() =>
    of({ templates: [...MAIL_OCCASIONS] as string[], locales: SUPPORTED_LOCALES }),
  ),
  get: jest.fn((template: string, locale: string) =>
    of({
      subject: `Subject: ${template} (${locale})`,
      html: `<html lang="${locale}"><head></head><body><table><tr><td>${template}</td></tr></table></body></html>`,
      text: `Server text: ${template} (${locale})`,
    }),
  ),
};
const site = { get: jest.fn(() => of({ defaultLocale: 'it' })) };

async function render(url = '/en/styleguide/email'): Promise<{
  harness: RouterTestingHarness;
  root: HTMLElement;
  settle: () => Promise<void>;
}> {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([{ path: ':lang/styleguide/email', component: Host }]),
      { provide: MailPreviewsApi, useValue: api },
      { provide: SiteApi, useValue: site },
    ],
  });
  await useLanguage('en');
  const harness = await RouterTestingHarness.create(url);
  const settle = (): Promise<void> => settleFixture(harness.fixture);
  await settle();
  return {
    harness,
    root: find(harness.fixture.nativeElement as HTMLElement, 'bx-styleguide-shells-email'),
    settle,
  };
}
const templateSelect = (root: HTMLElement): HTMLSelectElement =>
  find(root, '[data-testid="mail-template"] select');
const localeSelect = (root: HTMLElement): HTMLSelectElement =>
  find(root, '[data-testid="mail-locale"] select');
beforeEach(() => jest.clearAllMocks());

describe('StyleguideShellsEmail', () => {
  it('documents scheme, width and inbox with narrow and wide examples in both themes', async () => {
    const { root } = await render();
    const examples = [...root.querySelectorAll('[bxThemeStage]')];
    expect(
      examples.map(stage => [
        stage.getAttribute('data-scheme'),
        stage.querySelector('bx-mail-preview')?.getAttribute('data-width'),
      ]),
    ).toEqual([
      ['light', 'narrow'],
      ['light', 'wide'],
      ['dark', 'narrow'],
      ['dark', 'wide'],
    ]);
    expect(examples.every(stage => stage.textContent?.includes('In the inbox'))).toBe(true);
    expect(
      examples.every(stage => stage.querySelector('iframe')?.getAttribute('sandbox') === ''),
    ).toBe(true);
    expect(root.querySelector('details code')?.textContent).toContain('[inbox]');
  });
  it('uses the first server template and site default locale, not the UI locale, from the first preview', async () => {
    api.list.mockReturnValueOnce(
      of({ templates: ['invitation', 'contact-operator'], locales: SUPPORTED_LOCALES }),
    );
    const { root } = await render();
    expect(templateSelect(root).value).toBe('invitation');
    expect(localeSelect(root).value).toBe('it');
    expect(Array.from(localeSelect(root).options, option => option.value)).toEqual([
      ...SUPPORTED_LOCALES,
    ]);
    expect(api.get.mock.calls).toEqual([['invitation', 'it']]);
    expect(find(root, '[data-testid="mail-subject"]').textContent).toBe('Subject: invitation (it)');
    expect(find(root, '[data-testid="email-text"]').textContent).toBe(
      'Server text: invitation (it)',
    );
    const iframe = find<HTMLIFrameElement>(root, 'iframe');
    expect(iframe.srcdoc).toContain('<html lang="it">');
    expect(iframe.srcdoc).toContain('invitation');
    expect(iframe.getAttribute('sandbox')).toBe('');
    expect(iframe.srcdoc).toContain('<base target="_blank">');
  });
  it('offers all localized occasions and renders both parts for a selected occasion', async () => {
    const { root, settle } = await render();
    expect(MAIL_OCCASIONS).toHaveLength(13);
    expect(MAIL_OCCASIONS).toContain('comment-notification');
    expect(Array.from(templateSelect(root).options, option => option.value)).toEqual([
      ...MAIL_OCCASIONS,
    ]);
    expect(Array.from(templateSelect(root).options, option => option.label)).not.toContain(
      'contact-assignment',
    );
    // Selection uses the same path for every catalogue entry; one non-default entry protects that contract.
    templateSelect(root).value = 'newsletter';
    templateSelect(root).dispatchEvent(new Event('change'));
    await settle();
    expect(find<HTMLIFrameElement>(root, 'iframe').srcdoc).toContain('newsletter');
    expect(find(root, '[data-testid="email-text"]').textContent).toBe(
      'Server text: newsletter (it)',
    );
  });
  it('waits for settings instead of requesting a temporary hard-coded default', async () => {
    const delayed = new Subject<{ defaultLocale: string }>();
    site.get.mockReturnValueOnce(delayed);
    const rendering = render();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(api.get).not.toHaveBeenCalled();
    delayed.next({ defaultLocale: 'pl' });
    delayed.complete();
    const { root } = await rendering;
    expect(localeSelect(root).value).toBe('pl');
    expect(api.get.mock.calls).toEqual([['contact-operator', 'pl']]);
  });
  it('uses valid URL overrides immediately and safely defaults unknown values', async () => {
    const { root, harness, settle } = await render(
      '/en/styleguide/email?template=password-changed&locale=fr',
    );
    expect(templateSelect(root).value).toBe('password-changed');
    expect(localeSelect(root).value).toBe('fr');
    expect(api.get.mock.calls).toEqual([['password-changed', 'fr']]);
    await harness.navigateByUrl('/en/styleguide/email?template=unknown&locale=unknown');
    await settle();
    expect(api.get).toHaveBeenLastCalledWith('contact-operator', 'it');
    expect(templateSelect(root).value).toBe('contact-operator');
    expect(localeSelect(root).value).toBe('it');
  });
  it('previews the contact reply through the existing renderer when selected by the quote guide link', async () => {
    const { root } = await render(
      '/en/styleguide/email?template=contact-reply&locale=de#shells-email',
    );

    expect(templateSelect(root).value).toBe('contact-reply');
    expect(localeSelect(root).value).toBe('de');
    expect(api.get).toHaveBeenCalledWith('contact-reply', 'de');
    expect(find<HTMLIFrameElement>(root, 'iframe').srcdoc).toContain('contact-reply');
  });
  it('updates URL and preview on selection and restores the same state from a shared link', async () => {
    const { root, harness, settle } = await render('/en/styleguide/email?other=keep#shells-email');
    templateSelect(root).value = 'password-reset-notice';
    templateSelect(root).dispatchEvent(new Event('change'));
    await settle();
    localeSelect(root).value = 'pl';
    localeSelect(root).dispatchEvent(new Event('change'));
    await settle();
    const url = TestBed.inject(Router).url;
    expect(url).toContain('template=password-reset-notice');
    expect(url).toContain('locale=pl');
    expect(url).toContain('other=keep');
    expect(url).toMatch(/#shells-email$/);
    expect(api.get).toHaveBeenLastCalledWith('password-reset-notice', 'pl');
    await harness.navigateByUrl('/en/styleguide/email');
    await harness.navigateByUrl(url);
    await settle();
    expect(templateSelect(root).value).toBe('password-reset-notice');
    expect(localeSelect(root).value).toBe('pl');
    expect(find<HTMLIFrameElement>(root, 'iframe').srcdoc).toContain('<html lang="pl">');
  });
  it('preserves both choices when template and locale change before router navigation settles', async () => {
    const { root, settle } = await render();
    templateSelect(root).value = 'invitation';
    templateSelect(root).dispatchEvent(new Event('change'));
    localeSelect(root).value = 'de';
    localeSelect(root).dispatchEvent(new Event('change'));
    await settle();
    expect(templateSelect(root).value).toBe('invitation');
    expect(localeSelect(root).value).toBe('de');
    expect(api.get).toHaveBeenLastCalledWith('invitation', 'de');
    expect(TestBed.inject(Router).url).toContain('template=invitation&locale=de');
  });

  it('keeps token swatches and Twig documentation in the same section', async () => {
    const { harness, root } = await render();
    expect(find(root, 'section').id).toBe('shells-email');
    expect(root.textContent).toContain('mail/base.html.twig');
    expect(
      Array.from(root.querySelectorAll('[data-testid="email-palette"] tbody tr')).map(row => [
        row.querySelector('th')?.textContent?.trim(),
        row.querySelector('td')?.textContent?.trim(),
      ]),
    ).toEqual(Object.entries(EMAIL_TOKENS.colors));
    expect(
      harness.fixture.debugElement
        .queryAll(By.directive(Swatch))
        .map(element => element.injector.get(Swatch).bxSwatch()),
    ).toEqual(Object.values(EMAIL_TOKENS.colors));
  });
  it('accepts every catalogue locale and keeps controls consistent without recreating the page', async () => {
    const { root, harness, settle } = await render('/en/styleguide/email?locale=en');
    for (const locale of SUPPORTED_LOCALES) {
      await harness.navigateByUrl(`/en/styleguide/email?locale=${locale}`);
      await settle();
      expect(localeSelect(root).value).toBe(locale);
      expect(api.get).toHaveBeenLastCalledWith('contact-operator', locale);
      expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    }
  });
  it('shows an error and removes the previous preview when the next request fails', async () => {
    const { root, settle } = await render();
    api.get.mockReturnValueOnce(throwError(() => new Error('refused')));
    templateSelect(root).value = 'invitation';
    templateSelect(root).dispatchEvent(new Event('change'));
    await settle();
    expect(find(root, '[role="alert"]').textContent).toContain('could not be loaded');
    expect(root.querySelector('iframe')).toBeNull();
  });
  it('keeps the empty sandbox link isolation', () => {
    expect(previewDocument('<head></head>')).toBe('<head>\n<base target="_blank"></head>');
  });
});

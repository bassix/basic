import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MailDeliverabilityApi, ModulesAdminApi, type NewsletterSettings } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of, throwError } from 'rxjs';

import { AdminNewsletterSettings } from './newsletter-settings';

describe('Newsletter settings', () => {
  async function render(
    data: NewsletterSettings,
    { fail = false, canReadMail = true } = {},
  ): Promise<HTMLElement> {
    const newsletterSettings = jest.fn(() => of(data));
    if (fail) newsletterSettings.mockReturnValueOnce(throwError(() => new Error('offline')));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: MailDeliverabilityApi, useValue: { newsletterSettings } },
        { provide: ModulesAdminApi, useValue: {} },
        {
          provide: AdminSession,
          useValue: {
            can: (permission: string) => canReadMail && permission === 'mail.accounts.read',
          },
        },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    await TestBed.inject(AdminLanguage).choose('en');
    const fixture = TestBed.createComponent(AdminNewsletterSettings);
    const root = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
    if (fail) {
      expect(root.textContent).not.toContain('Newsletter sending is ready.');
      root.querySelector('button')?.click();
      await fixture.whenStable();
      expect(newsletterSettings).toHaveBeenCalledTimes(2);
    }
    return root;
  }

  it('shows the dated recovery decision as plain text after release', async () => {
    const root = await render({
      blockedReason: null,
      recoveryHeld: false,
      releaseSince: '2025-01-01',
      releaseReason: '<b>Source lost</b>',
      held: false,
      hasPublicList: true,
    });
    expect(root.textContent).toContain('2025-01-01');
    expect(root.textContent).toContain('<b>Source lost</b>');
  });

  it('explains recovery without offering the bounce resume action', async () => {
    const root = await render({
      blockedReason: null,
      recoveryHeld: true,
      held: false,
      hasPublicList: true,
    });
    expect(root.textContent).toContain('supplies the unsubscribe list');
    expect(root.textContent).not.toContain('Newsletter sending is ready.');
    expect(root.querySelector('.cards a')).toBeNull();
  });

  it('shows a safety hold even when a pause takes precedence, without a resume action', async () => {
    const root = await render({
      blockedReason: 'communication_paused',
      held: true,
      hasPublicList: null,
    });
    expect(root.textContent).toContain('Sending is paused');
    expect(root.textContent).toContain('Newsletter sending is held');
    expect(root.textContent).toContain('Contact and system mail');
    expect(root.querySelector('.cards a')?.getAttribute('href')).toBe('/email/delivery');
    expect(root.querySelector('.cards button')).toBeNull();
  });

  it('hides the delivery link without mail account read permission', async () => {
    const root = await render(
      { blockedReason: 'newsletter_held', held: true, hasPublicList: null },
      { canReadMail: false },
    );
    expect(root.querySelector('.cards a')).toBeNull();
  });

  it('retries a failed read without inferring the existence of a public list', async () => {
    const root = await render(
      { blockedReason: null, held: false, hasPublicList: null },
      { fail: true },
    );
    expect(root.textContent).toContain('Newsletter sending is ready.');
    expect(root.textContent).toContain('Not checkable');
  });
});

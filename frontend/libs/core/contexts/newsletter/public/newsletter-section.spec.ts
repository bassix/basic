import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentInjector, type Type, createComponent } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { ApiError, SiteApi } from '@basic/api';
import { Button } from '@basic/components';
import { loadContactPage } from '@basic/contexts/contact';
import { NewsletterApi } from '@basic/contexts/newsletter/api';
import { SUPPORTED_LOCALES, type Locale } from '@basic/i18n';
import { FOOTER_OPTIONS } from '@basic/templates';
import { TranslocoService } from '@jsverse/transloco';
import { Subject, of, throwError } from 'rxjs';

import { StartPage } from '../../../pages-default/start/start-page';
import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { NewsletterSection } from './newsletter-section';

interface RenderedSection {
  readonly fixture: ComponentFixture<unknown>;
  readonly api: { readonly publicLists: jest.Mock; readonly token: jest.Mock };
  readonly root: HTMLElement;
}

describe('NewsletterSection', () => {
  async function render(
    component: Type<unknown>,
    placements: readonly string[],
    available = true,
    requestFails = false,
    lists: readonly object[] = [{ id: 'l1', key: 'news', names: { en: 'News' } }],
    locale: Locale = 'en',
  ): Promise<RenderedSection> {
    const api = {
      publicLists: jest.fn(() =>
        requestFails ? throwError(() => new ApiError(404)) : of({ available, lists }),
      ),
      token: jest.fn(() => of({ ts0: 1, ts: 1, nonce: 'a'.repeat(32), sig: 'b'.repeat(64) })),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: SiteApi, useValue: { get: () => of({ modules: ['newsletter', 'contact'] }) } },
        provideRouter([]),
        provideCoreTexts(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: NewsletterApi, useValue: api },
        { provide: FOOTER_OPTIONS, useValue: { newsletter: { placements } } },
      ],
    });
    await useLanguage(locale);
    const fixture = TestBed.createComponent(component);
    await settle(fixture);
    return { fixture, api, root: fixture.nativeElement as HTMLElement };
  }

  it.each([
    [StartPage, 'home'],
    [null, 'contact'],
  ] as const)(
    'places the section on %p only when its placement is enabled',
    async (component, placement) => {
      const page = component ?? (await loadContactPage());
      const shown = await render(page, [placement]);
      expect(shown.root.querySelector('#newsletter')).not.toBeNull();
      const name = find<HTMLInputElement>(shown.root, 'bx-newsletter-signup input[name="name"]');
      expect(name.required).toBe(false);
      expect(name.getAttribute('maxlength')).toBeNull();
      expect(shown.api.publicLists).toHaveBeenCalled();
      if (placement === 'contact') {
        expect(shown.root.querySelector('.details')?.nextElementSibling?.tagName).toBe(
          'BX-NEWSLETTER-SECTION',
        );
      } else {
        expect(shown.root.lastElementChild?.tagName).toBe('BX-NEWSLETTER-SECTION');
      }
      TestBed.resetTestingModule();
      const hidden = await render(page, []);
      expect(hidden.root.querySelector('bx-newsletter-section')).toBeNull();
      expect(hidden.api.publicLists).not.toHaveBeenCalled();
      expect(hidden.api.token).not.toHaveBeenCalled();
    },
  );

  it.each(SUPPORTED_LOCALES)(
    'distinguishes the newsletter address from the contact address in %s without changing visible labels',
    async locale => {
      const { root } = await render(
        await loadContactPage(),
        ['contact'],
        true,
        false,
        undefined,
        locale,
      );
      const texts = TestBed.inject(TranslocoService);
      const contact = find<HTMLInputElement>(root, 'bx-contact-form input[name="email"]');
      const newsletter = find<HTMLInputElement>(root, 'bx-newsletter-signup input[name="email"]');
      const name = newsletter.getAttribute('aria-label');

      expect(contact.getAttribute('aria-label')).toBeNull();
      expect(contact.labels?.[0]?.textContent?.trim()).toBe(
        `${texts.translate('contact.form.email')} *`,
      );
      expect(name).toBe(texts.translate('newsletter.signup.emailLabel'));
      expect(name).toContain(texts.translate('newsletter.signup.email'));
      expect(name).not.toBe(texts.translate('contact.form.email'));
      expect(newsletter.labels?.[0]?.textContent?.trim()).toBe(
        `${texts.translate('newsletter.signup.email')} *`,
      );
    },
  );

  it('keeps a hand-placed section independent of placements and uses the secondary action', async () => {
    const r = await render(NewsletterSection, []);
    expect(r.root.querySelector('#newsletter')).not.toBeNull();
    expect(r.fixture.debugElement.query(By.directive(Button)).injector.get(Button).variant()).toBe(
      'secondary',
    );
    expect(r.api.publicLists).toHaveBeenCalledTimes(1);
    expect(r.api.token).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'renders nothing without errors or a token when unavailable (request fails: %s)',
    async requestFails => {
      const r = await render(NewsletterSection, ['home', 'contact'], false, requestFails);
      expect(r.root.querySelector('section')).toBeNull();
      expect(r.root.classList.contains('available')).toBe(false);
      expect(r.api.publicLists).toHaveBeenCalledTimes(1);
      expect(r.api.token).not.toHaveBeenCalled();
    },
  );

  it('renders nothing when the server withdraws the offer because there is no public list', async () => {
    const r = await render(NewsletterSection, ['home', 'contact'], false, false, []);
    expect(r.root.querySelector('section')).toBeNull();
    expect(r.root.classList.contains('available')).toBe(false);
    expect(r.api.token).not.toHaveBeenCalled();
  });

  it('stays as the server drew it while the answer of a section that hydrates later is on its way', async () => {
    const answer = new Subject<{ available: boolean; lists: object[] }>();
    TestBed.configureTestingModule({
      providers: [
        { provide: SiteApi, useValue: { get: () => of({ modules: ['newsletter', 'contact'] }) } },
        provideRouter([]),
        provideCoreTexts(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: NewsletterApi, useValue: { publicLists: () => answer, token: () => of() } },
      ],
    });
    await useLanguage();
    const host = document.createElement('bx-newsletter-section');
    host.className = 'available';
    host.setAttribute('data-lists', '2');
    document.body.append(host);
    const ref = createComponent(NewsletterSection, {
      environmentInjector: TestBed.inject(EnvironmentInjector),
      hostElement: host,
    });
    ref.changeDetectorRef.detectChanges();

    expect(host.classList.contains('available')).toBe(true);
    expect(host.querySelector('section')).not.toBeNull();
    expect(host.getAttribute('data-lists')).toBe('2');

    answer.next({ available: false, lists: [] });
    ref.changeDetectorRef.detectChanges();

    expect(host.classList.contains('available')).toBe(false);
    expect(host.querySelector('section')).toBeNull();
    ref.destroy();
    host.remove();
  });
});

import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { maskContact, SiteApi } from '@basic/api';
import { type Locale } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { of } from 'rxjs';

import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';
import { CONTACT_SIDEBAR, type ContactSidebar } from '../contact-sidebar';

import { ContactPage } from './contact-page';

@Component({ selector: 'bx-direct', template: '<p class="direct">Direct</p>' })
class Direct {}

describe('ContactPage', () => {
  async function render(
    lang: Locale,
    sidebar: ContactSidebar | null = null,
    title?: string,
  ): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideCoreTexts(),
        { provide: SiteApi, useValue: { get: () => of({ modules: ['contact'] }) } },
        { provide: CONTACT_SIDEBAR, useValue: sidebar },
      ],
    });
    await useLanguage(lang);
    if (title)
      TestBed.inject(TranslocoService).setTranslation({ 'contact.page.title': title }, lang);
    const fixture = TestBed.createComponent(ContactPage);

    await settle(fixture);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/operator').flush({
      legalName: 'Example',
      tradeName: null,
      contacts: {
        email: maskContact('email', 'public@example.invalid'),
        phone: maskContact('phone', '+49 221 4710142'),
        mobile: maskContact('mobile', '+49 151 5550144'),
        whatsapp: maskContact('whatsapp', '+49 151 5550144'),
      },
    });
    http.match(() => true);
    await settle(fixture);

    return fixture.nativeElement as HTMLElement;
  }

  it('has one heading, the contact links, the note about the e-mail to the operator and the form', async () => {
    const root = await render('en');

    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(find(root, 'h1').textContent).toBe('Contact');
    expect(
      Array.from(root.querySelectorAll('bx-public-contacts a'), link => link.getAttribute('href')),
    ).toEqual([
      'mailto:public@example.invalid',
      'tel:+492214710142',
      'tel:+491515550144',
      'https://wa.me/491515550144',
    ]);
    expect(
      Array.from(root.querySelectorAll('.columns > section'), section => section.className),
    ).toEqual(['write', 'details']);
    expect(Array.from(root.querySelectorAll('.channel'), label => label.textContent)).toEqual([
      'E-mail:',
      'Tel.:',
      'Mobile:',
    ]);
    expect(root.querySelectorAll('.details bx-public-contacts dl.links')).toHaveLength(1);
    expect(root.querySelectorAll('.details .detail')).toHaveLength(3);
    expect(root.querySelectorAll('.details .chat')).toHaveLength(1);
    expect(find(root, '.note').textContent).toContain('sent by e-mail to the operator');
    expect(find(root, 'bx-contact-form form').getAttribute('action')).toBe('/contact');
    expect(root.querySelectorAll('#contact-form')).toHaveLength(1);
    expect(find(root, '#contact-form bx-contact-form')).toBe(find(root, 'bx-contact-form'));
    // the note for visitors without JavaScript does not link to the page it is on
    expect(find(root, 'noscript').innerHTML).not.toContain('<a');
  });

  it('is translated', async () => {
    const root = await render('de');

    expect(find(root, 'h1').textContent).toBe('Kontakt');
    expect(find(root, '.lead').textContent).toBe(
      'Haben Sie eine Frage oder ein Anliegen? Schreiben Sie uns\u00a0– wir antworten per E-Mail.',
    );
    expect(find(root, '.details h2').textContent).toBe('Weitere Kontaktmöglichkeiten');
    expect(Array.from(root.querySelectorAll('.channel'), label => label.textContent)).toEqual([
      'E-Mail:',
      'Tel.:',
      'Handy:',
    ]);
    expect(find(root, 'button[type="submit"]').textContent).toContain('Nachricht senden');
  });

  it.each([
    ['en', 'Write to us'],
    ['de', 'Schreiben Sie uns'],
    ['pl', 'Prosimy do nas napisać'],
    ['fr', 'Écrivez-nous'],
    ['es', 'Escríbanos'],
    ['nl', 'Schrijf ons'],
    ['it', 'Ci scriva'],
  ] as const)('%s uses the formal register in the contact heading', async (locale, heading) => {
    const root = await render(locale);

    expect(find(root, '.write h2').textContent).toBe(heading);
  });

  it('keeps project overrides while loading the remaining scoped texts', async () => {
    const root = await render('en', null, 'Talk to the team');
    expect(find(root, 'h1').textContent).toBe('Talk to the team');
    expect(find(root, '.write h2').textContent).toBe('Write to us');
  });

  it('has no sidebar by default', async () => {
    const root = await render('en');

    expect(root.querySelector('aside')).toBeNull();
    expect(find(root, '.columns').classList.contains('with-sidebar')).toBe(false);
  });

  it('puts a build-out sidebar after the form and before the details, as a labelled landmark', async () => {
    const root = await render('en', { component: Direct, labelKey: 'contact.page.details' });

    expect(
      Array.from(root.querySelectorAll('.columns > *'), child => child.className.split(' ')[0]),
    ).toEqual(['write', 'sidebar', 'details', 'newsletter']);
    expect(find(root, 'aside').getAttribute('aria-label')).toBe('Other contact options');
    expect(find(root, 'aside .direct').textContent).toBe('Direct');
    expect(find(root, '.columns').classList.contains('with-sidebar')).toBe(true);
  });
});

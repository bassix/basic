import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { PublicModuleState } from '@basic/api';
import { PAGE_FRAME_OPTIONS } from '@basic/components';
import { of } from 'rxjs';

import { find, frame } from '../../testing/dom';
import { FakeIntersectionObserver } from '../../testing/intersection-observer';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { LegalLayout } from './legal-layout';

@Component({
  imports: [LegalLayout],
  template:
    '<bx-legal-layout title="T" updatedAt="2026-10-25T10:00:00Z" [templateNotice]="true"><p>Body</p></bx-legal-layout>',
})
class HostWithContent {}

@Component({
  imports: [LegalLayout],
  template:
    '<bx-legal-layout title="T" updatedAt="2026-10-25T10:00:00Z" [headings]="headings">' +
    '<h2>Provider</h2><p>a</p><h2></h2><h2>Contact</h2></bx-legal-layout>',
})
class HostWithHeadings {
  public readonly headings = ['Provider', '', 'Contact'];
}

const entries = (root: HTMLElement, place: '.aside' | '.disclosure'): HTMLAnchorElement[] =>
  Array.from(root.querySelectorAll<HTMLAnchorElement>(`nav${place} a`));

async function renderHeadings(): Promise<{ root: HTMLElement; detect: () => void }> {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), provideRouter([{ path: '**', children: [] }])],
  });
  await useLanguage();
  await TestBed.inject(Router).navigateByUrl('/de/impressum');
  const fixture = TestBed.createComponent(HostWithHeadings);

  await settle(fixture);

  return { root: fixture.nativeElement as HTMLElement, detect: () => fixture.detectChanges() };
}

async function render(
  language: 'en' | 'de' = 'en',
  templateNotice?: boolean,
): Promise<HTMLElement> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
  await useLanguage(language);
  const fixture = TestBed.createComponent(LegalLayout);

  fixture.componentRef.setInput('title', 'Privacy policy');
  fixture.componentRef.setInput('updatedAt', '2026-10-25T23:30:00Z');

  if (templateNotice !== undefined) {
    fixture.componentRef.setInput('templateNotice', templateNotice);
  }
  await settle(fixture);
  // a polite alert created in the browser fills its status region one frame after it appeared
  await frame();
  await settle(fixture);

  return fixture.nativeElement as HTMLElement;
}

describe('LegalLayout', () => {
  it('aligns the legal body with the configured frame and renders the shared closing band', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([]),
        {
          provide: PublicModuleState,
          useValue: { publicActive: (module: string) => of(module === 'contact') },
        },
        {
          provide: PAGE_FRAME_OPTIONS,
          useValue: {
            bodyAlign: 'content',
            bodySize: 'small',
            closing: { titleKey: 'page.cta.title' },
          },
        },
      ],
    });
    await useLanguage('en');
    const fixture = TestBed.createComponent(HostWithContent);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(find(root, '.legal').classList).toContain('content-edge');
    expect(find(root, '.legal').classList).toContain('small-body');
    expect(find(root, '.text').textContent).toBe('Body');
    expect(find(root, 'bx-contact-cta .closing h2').textContent).toBe("Let's talk");
  });
  it('lets operator address and register prose shrink without clipping or truncation', () => {
    const styles = readFileSync(join(__dirname, 'legal-layout.scss'), 'utf8');
    expect(styles).toMatch(/\.text \{\s*@apply min-w-0 max-w-full wrap-anywhere;/);
  });

  it('shows the title as the only first-level heading, in an article', async () => {
    const root = await render();

    expect(Array.from(root.querySelectorAll('h1')).map(h => h.textContent)).toEqual([
      'Privacy policy',
    ]);
    expect(root.querySelector('bx-page-head header h1')).not.toBeNull();
  });

  it('shows the update date in a time element, in the language and time zone of the site', async () => {
    const english = find(await render('en'), 'time');

    expect(english.getAttribute('datetime')).toBe('2026-10-25T23:30:00Z');
    // 23:30 UTC is already the 26th in Berlin (UTC+1 after the clocks went back)
    expect(english.textContent).toBe('26/10/2026');
    TestBed.resetTestingModule();
    expect(find(await render('de'), 'time').textContent).toBe('26.10.2026');
  });

  it('labels the date in the language', async () => {
    expect(find(await render('en'), '.updated').textContent).toContain('Last updated');
    TestBed.resetTestingModule();
    expect(find(await render('de'), '.updated').textContent).toContain('Zuletzt aktualisiert');
  });

  it('puts the content into the text area', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
    await useLanguage();
    const fixture = TestBed.createComponent(HostWithContent);

    await settle(fixture);

    expect(find(fixture.nativeElement as HTMLElement, '.text > p').textContent).toBe('Body');
  });

  it('reads the address of the page in the browser, for the printout', async () => {
    const root = await render();

    expect(find(root, '.address').textContent).toBe(window.location.href);
  });

  it('shows no template notice by default or when it is off', async () => {
    expect((await render()).querySelector('bx-alert')).toBeNull();
    TestBed.resetTestingModule();
    expect((await render('en', false)).querySelector('bx-alert')).toBeNull();
  });

  it('shows the template notice as an info alert below the text, in the language', async () => {
    const english = await render('en', true);
    const alert = find(english, 'article .main > bx-alert');

    expect(alert.getAttribute('data-tone')).toBe('info');
    expect(alert.querySelector('[role=status]')).not.toBeNull();
    expect(alert.textContent).toContain(
      'Template, have it reviewed by a lawyer before going live.',
    );
    // after the text, still inside the article
    expect(find(english, '.text').nextElementSibling).toBe(alert);
    TestBed.resetTestingModule();
    expect(find(await render('de', true), 'bx-alert').textContent).toContain(
      'Vorlage, vor der Veröffentlichung rechtlich prüfen lassen.',
    );
  });

  it('keeps the notice after the projected content', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
    await useLanguage();
    const fixture = TestBed.createComponent(HostWithContent);

    await settle(fixture);

    const text = find(fixture.nativeElement as HTMLElement, '.text');

    expect(text.querySelector('bx-alert')).toBeNull();
    expect(text.nextElementSibling?.tagName).toBe('BX-ALERT');
  });

  it('lists the second-level headings as a section index in two places, with anchors that keep the page', async () => {
    const { root } = await renderHeadings();

    for (const place of ['.aside', '.disclosure'] as const) {
      const links = entries(root, place);

      // the heading without text has no entry, but keeps its number
      expect(links.map(link => link.textContent.trim())).toEqual(['Provider', 'Contact']);
      // router links keep the page: with <base href="/">, a plain "#section-1" would lead to the home page
      expect(links.map(link => link.getAttribute('href'))).toEqual([
        '/de/impressum#section-1',
        '/de/impressum#section-3',
      ]);
    }
    expect(find(root, 'nav.aside').getAttribute('aria-label')).toBe('On this page');
    expect(find(root, 'article.legal').classList.contains('with-index')).toBe(true);
    expect(find(root, 'nav.aside .aside-title').textContent.trim()).toBe('On this page');
    expect(Array.from(root.querySelectorAll('.text h2'), heading => heading.id)).toEqual([
      'section-1',
      'section-2',
      'section-3',
    ]);
  });

  it('shows the index below xl as a closed disclosure above the text', async () => {
    const { root } = await renderHeadings();
    const details = find<HTMLDetailsElement>(root, 'nav.disclosure details');

    expect(details.open).toBe(false);
    expect(find(root, 'nav.disclosure summary').textContent.trim()).toBe('On this page');
    expect(find(root, 'bx-page-head').nextElementSibling).toBe(find(root, 'article.legal'));
    expect(find(root, '.address').nextElementSibling).toBe(find(root, 'nav.disclosure'));
    expect(find(root, 'nav.disclosure').nextElementSibling).toBe(find(root, '.text'));
  });

  it('marks the section in view and the chosen one with aria-current', async () => {
    const restore = FakeIntersectionObserver.install();

    try {
      const { root, detect } = await renderHeadings();
      const marked = (): string[] =>
        entries(root, '.aside')
          .filter(link => link.getAttribute('aria-current') === 'location')
          .map(link => link.textContent.trim());

      expect(marked()).toEqual([]);
      FakeIntersectionObserver.created[0]?.report({ 'section-3': true });
      detect();
      expect(marked()).toEqual(['Contact']);

      entries(root, '.aside')[0]?.click();
      detect();
      expect(marked()).toEqual(['Provider']);
      expect(entries(root, '.disclosure').map(link => link.getAttribute('aria-current'))).toEqual([
        'location',
        null,
      ]);
    } finally {
      restore();
    }
  });

  it('shows no section index for a text without headings and keeps the text in the one column', async () => {
    const root = await render();

    // the breadcrumb of the head is a nav too; the section index is not there
    expect(root.querySelector('article.legal nav')).toBeNull();
    // the two-column grid of xl belongs to an article with an index only
    expect(find(root, 'article.legal').classList.contains('with-index')).toBe(false);
  });

  describe('page frame options', () => {
    it('keeps the starter head without options', async () => {
      const root = await render();

      expect(find(root, 'bx-page-head').hasAttribute('data-tone')).toBe(false);
      expect(find(root, 'bx-page-head').hasAttribute('data-align')).toBe(false);
      expect(find(root, 'bx-page-head .eyebrow').textContent.trim()).toBe('');
    });

    it.each(['dark', 'dark-gradient'])(
      'gives the head the %s band, eyebrow and content edge',
      async tone => {
        TestBed.configureTestingModule({
          providers: [
            provideCoreTexts(),
            provideRouter([]),
            {
              provide: PAGE_FRAME_OPTIONS,
              useValue: {
                head: {
                  tone,
                  align: 'content',
                  breadcrumbDensity: 'compact',
                  breadcrumbTone: 'muted',
                  eyebrow: { key: 'shell.home' },
                },
              },
            },
          ],
        });
        await useLanguage('en');
        const fixture = TestBed.createComponent(LegalLayout);

        fixture.componentRef.setInput('title', 'Imprint');
        fixture.componentRef.setInput('updatedAt', '2026-10-25T10:00:00Z');
        await settle(fixture);
        const root = fixture.nativeElement as HTMLElement;

        expect(find(root, 'bx-page-head').getAttribute('data-tone')).toBe(tone);
        expect(find(root, 'bx-page-head').getAttribute('data-align')).toBe('content');
        expect(find(root, 'bx-page-head .eyebrow').textContent.trim()).toBe('Home');
        expect(find(root, '.updated').classList).toContain('on-band');
        expect(find(root, 'bx-breadcrumbs').getAttribute('data-density')).toBe('compact');
        expect(find(root, 'bx-breadcrumbs').getAttribute('data-link-tone')).toBe('muted');
      },
    );

    it('takes the eyebrow of legal pages from legalEyebrow when the head eyebrow is a section line', async () => {
      TestBed.configureTestingModule({
        providers: [
          provideCoreTexts(),
          provideRouter([]),
          {
            provide: PAGE_FRAME_OPTIONS,
            useValue: { head: { eyebrow: 'section', legalEyebrow: 'shell.home' } },
          },
        ],
      });
      await useLanguage('en');
      const fixture = TestBed.createComponent(LegalLayout);

      fixture.componentRef.setInput('title', 'Imprint');
      fixture.componentRef.setInput('updatedAt', '2026-10-25T10:00:00Z');
      await settle(fixture);

      expect(
        find(fixture.nativeElement as HTMLElement, 'bx-page-head .eyebrow').textContent.trim(),
      ).toBe('Home');
    });
  });
});

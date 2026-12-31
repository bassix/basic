import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { SUPPORTED_LOCALES, type Locale } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';

import { StarterStartPage } from './starter-start-page';

const I18N = join(__dirname, '..', '..', '..', 'i18n');

function catalogue(locale: string): { starter: Record<string, unknown> } {
  return JSON.parse(readFileSync(join(I18N, locale, 'core.json'), 'utf8')) as {
    starter: Record<string, unknown>;
  };
}

/** The visible words of the page: every text under `starter` except the SEO texts and what belongs to the pictures. */
function words(node: unknown, path = ''): number {
  if (typeof node === 'string') {
    return path.endsWith('.alt') || path.startsWith('flow.') ? 0 : node.trim().split(/\s+/).length;
  }

  return Object.entries(node as Record<string, unknown>)
    .filter(([key]) => path !== '' || key !== 'meta')
    .reduce((sum, [key, child]) => sum + words(child, path === '' ? key : `${path}.${key}`), 0);
}

describe('StarterStartPage', () => {
  async function render(locale: Locale = 'en'): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: ':lang', component: StarterStartPage }]),
        provideTransloco({ config: { availableLangs: ['en', 'de'], defaultLang: 'en' } }),
      ],
    });
    TestBed.inject(TranslocoService).setTranslation(catalogue(locale), locale);
    TestBed.inject(TranslocoService).setActiveLang(locale);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/${locale}`);

    const element = harness.routeNativeElement;
    if (!element) throw new Error('The start page did not render.');

    return element;
  }

  it('opens with the brand banner, then names the page with the only level 1 heading', async () => {
    const root = await render();

    expect(root.firstElementChild?.tagName).toBe('BX-BRAND-BANNER');
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('h1')?.textContent).toBe(
      'Your website starts on a finished foundation',
    );
    expect(root.querySelector('bx-brand-banner')?.nextElementSibling).toBe(
      root.querySelector('.intro'),
    );
  });

  it('shows the sections in order: head, intro, two parts, goal, picture, outlook, closing', async () => {
    const root = await render();
    const order = Array.from(root.children).map(
      child => child.className.split(' ')[0] ?? child.tagName,
    );

    expect(order).toEqual(['banner', 'intro', 'part', 'part', 'goal', 'how', 'part', 'closing']);
    expect(
      Array.from(root.querySelectorAll('h1, h2, [role=heading]'), h => h.textContent?.trim()),
    ).toEqual([
      'Your website starts on a finished foundation',
      'The AI software factory',
      'The website foundation',
      'How it fits together',
      'What comes next',
      'Take a look inside',
    ]);
  });

  it('links each section to the localized article in reading order', async () => {
    const root = await render('de');
    expect(
      Array.from(root.querySelectorAll('a[href^="/de/ueber/"]'), link => link.getAttribute('href')),
    ).toEqual([
      '/de/ueber/ki-softwarefabrik',
      '/de/ueber/website-grundlage',
      '/de/ueber/module',
      '/de/ueber/ki-softwarefabrik',
      '/de/ueber/eigenes-projekt',
      '/de/ueber/ausblick',
    ]);
  });

  it('links to admin sign-in twice and to the diagram section once', async () => {
    const root = await render('en');
    const links = Array.from(root.querySelectorAll('a.action')).map(a => [
      a.textContent?.trim(),
      a.getAttribute('href'),
    ]);

    expect(links).toEqual([
      ['Sign in to the admin area', '/admin/login?lang=en'],
      ['How it fits together', '/en#how-it-fits'],
      ['Sign in to the admin area', '/admin/login?lang=en'],
    ]);
    expect(root.querySelector('#how-it-fits bx-starter-diagram')).not.toBeNull();
  });

  it('keeps the language when it jumps to the picture and reaches the section', async () => {
    const root = await render('de');
    const jump = root.querySelector<HTMLAnchorElement>('a.action.secondary');

    expect(jump?.getAttribute('href')).toBe('/de#how-it-fits');
    jump?.click();
    await TestBed.inject(ApplicationRef).whenStable();
    expect(TestBed.inject(Router).url).toBe('/de#how-it-fits');
    expect(root.querySelector('#how-it-fits')).not.toBeNull();
  });

  it('marks the three outlook cards as planned and keeps the text side alternating', async () => {
    const root = await render();
    const sections = Array.from(root.querySelectorAll('bx-content-section'));

    expect(sections.map(s => s.getAttribute('data-text-side'))).toEqual(['left', 'right', 'left']);
    expect(
      Array.from(root.querySelectorAll('bx-content-section:last-of-type li bx-badge')).map(b =>
        b.textContent?.trim(),
      ),
    ).toEqual(['Planned', 'Planned', 'Planned']);
  });

  it('draws the factory with the labels of the language, a caption and its content as text', async () => {
    // at once, not deferred: the way back to the page needs its full height
    const root = await render('de');
    const diagram = root.querySelector('#how-it-fits .diagram');

    expect(diagram?.getAttribute('data-name')).toBe('flow');
    expect(root.querySelector('#how-it-fits details li')?.textContent).toBe(
      'Der Weg einer Änderung in sechs Schritten.',
    );
    expect(diagram?.querySelector('.wide')?.textContent).toContain('Änderungsvorschlag');
    expect(diagram?.querySelector('.wide')?.textContent).toContain('nie vom Autor selbst');
    expect(root.querySelector('#how-it-fits figcaption')?.textContent).toBe(
      'Die Nummern stehen an den Übergaben. Was an jeder geschieht, lesen Sie unter dem Bild.',
    );
  });

  it('explains the six numbers of the picture, the way back and what is special, in this order', async () => {
    const root = await render('en');
    const how = root.querySelector('#how-it-fits');

    expect(
      Array.from(
        how?.children ?? [],
        child => child.className.split(' ').find(part => part !== '') ?? child.tagName,
      ),
    ).toEqual([
      'heading',
      'lead',
      'BX-STARTER-DIAGRAM',
      'subheading',
      'steps',
      'back',
      'copy',
      'more',
    ]);
    expect(Array.from(how?.querySelectorAll('h3') ?? [], h => h.textContent)).toEqual([
      'The six hand-overs',
      'A wish becomes a task.',
      'The task goes to one agent.',
      'The work comes back as a proposal.',
      'Others check the proposal.',
      'A fixed rule takes the change in.',
      'Everything finished becomes a version.',
      'The way back is part of it',
      'What makes it special',
    ]);
    // the list counts for a screen reader, the circle is for the eye
    expect(
      Array.from(how?.querySelectorAll('ol[role=list] > li > .number[aria-hidden=true]') ?? [], n =>
        n.textContent?.trim(),
      ),
    ).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(how?.querySelectorAll('.copy li strong')).toHaveLength(5);
    expect(Array.from(how?.querySelectorAll('.more a') ?? [], a => a.getAttribute('href'))).toEqual(
      ['/en/about/ai-software-factory', '/en/about/your-own-project'],
    );
  });

  it('shows one illustration per part, each with a text alternative', async () => {
    const root = await render();

    expect(
      Array.from(root.querySelectorAll('bx-content-section img'), img => img.getAttribute('src')),
    ).toEqual([
      '/assets/starter/workshop-light.webp',
      '/assets/starter/foundation-light.webp',
      '/assets/starter/outlook-light.webp',
    ]);
    // all of them stand below the first view
    expect(root.querySelectorAll('bx-content-section img:not([loading=lazy])')).toHaveLength(0);
    expect(root.querySelector('bx-content-section img')?.getAttribute('alt')).toContain(
      'A sketch becomes a half-finished page',
    );
  });

  it.each(SUPPORTED_LOCALES)('has 300 to 900 words in %s', locale => {
    const count = words(catalogue(locale).starter);

    expect(count).toBeGreaterThanOrEqual(300);
    expect(count).toBeLessThanOrEqual(900);
  });

  it.each(SUPPORTED_LOCALES)('has no vendor, person or link in the %s copy', locale => {
    const text = JSON.stringify(catalogue(locale).starter);

    expect(text).not.toMatch(/https?:|#\d|@|claude|codex|openai|anthropic|gitea|gpt/i);
  });
});

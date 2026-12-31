import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MediaApi, PublicModuleState, type MediaRef } from '@basic/api';
import { TranslocoService } from '@jsverse/transloco';
import { Observable, of } from 'rxjs';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import {
  PAGE_FRAME_OPTIONS,
  type ClosingBand,
  type PublicFrameType,
} from '../page-frame-options/page-frame-options';

import { ContactCta } from './contact-cta';

@Component({
  selector: 'bx-project-closing-test',
  template: '<h2>Project closing</h2><a href="/project">Project action</a>',
})
class ProjectClosing {}

async function render(
  options: Partial<ClosingBand>,
  lookup: (key: string, locale: string) => Observable<MediaRef | null> = () => of(null),
  active = true,
): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideCoreTexts(),
      { provide: PublicModuleState, useValue: { publicActive: () => of(active) } },
      { provide: MediaApi, useValue: { byKey: lookup } },
      {
        provide: PAGE_FRAME_OPTIONS,
        useValue: { closing: { titleKey: 'page.cta.title', textKey: 'page.cta.text', ...options } },
      },
    ],
  });
  await useLanguage('en');
  const fixture = TestBed.createComponent(ContactCta);
  await settle(fixture);
  return fixture.nativeElement as HTMLElement;
}

describe('Closing band layouts', () => {
  it('exposes the gradient tone while retaining the named section and contact action', async () => {
    const root = await render({ tone: 'dark-gradient' });

    expect(root.getAttribute('data-closing')).toBe('dark-gradient');
    expect(find(root, '.closing').getAttribute('aria-labelledby')).toBe(find(root, 'h2').id);
    expect(find(root, 'h2').textContent).toBe("Let's talk");
    expect(find(root, '.action').getAttribute('href')).toBe('/en/contact#contact-form');
  });

  it.each<PublicFrameType>(['page', 'post', 'listing', 'topic', 'legal', 'not-found'])(
    'renders the same band for %s and honours an explicit exclusion',
    async pageType => {
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          provideCoreTexts(),
          { provide: PublicModuleState, useValue: { publicActive: () => of(true) } },
          {
            provide: PAGE_FRAME_OPTIONS,
            useValue: {
              closing: { titleKey: 'page.cta.title', on: [pageType], padding: 'none' },
            },
          },
        ],
      });
      await useLanguage('en');
      const fixture = TestBed.createComponent(ContactCta);
      fixture.componentRef.setInput('pageType', pageType);
      await settle(fixture);
      const root = fixture.nativeElement as HTMLElement;
      expect(find(root, '.closing h2').textContent).toBe("Let's talk");
      expect(find(root, '.closing').getAttribute('data-padding')).toBe('none');
      fixture.componentRef.setInput('pageType', pageType === 'page' ? 'legal' : 'page');
      await settle(fixture);
      expect(root.querySelector('section')).toBeNull();
      expect(root.hasAttribute('hidden')).toBe(true);
    },
  );
  it.each([undefined, 'default', 'none'] as const)(
    'selects section padding %s around a project component',
    async padding => {
      const root = await render({ component: ProjectClosing, padding });

      expect(find(root, '.closing').getAttribute('data-padding')).toBe(
        padding === 'none' ? 'none' : null,
      );
      expect(root.querySelectorAll('.closing .inner bx-project-closing-test')).toHaveLength(1);
    },
  );
  it('replaces only the body with one project component and keeps an accessible band name', async () => {
    const root = await render({
      component: ProjectClosing,
      tone: 'dark',
      secondLineKey: 'shell.home',
    });

    expect(root.getAttribute('data-closing')).toBe('dark');
    expect(root.querySelectorAll('.closing .inner bx-project-closing-test')).toHaveLength(1);
    expect(find(root, '.closing').getAttribute('aria-label')).toBe("Let's talk");
    expect(find(root, '.closing').hasAttribute('aria-labelledby')).toBe(false);
    expect(find(root, 'h2').textContent).toBe('Project closing');
    expect(find(root, 'a').getAttribute('href')).toBe('/project');
    expect(root.querySelector('.statement, .action, .accent')).toBeNull();
  });

  it.each(
    (['split', 'stacked'] as const).flatMap(layout =>
      (['plain', 'accent', 'accent-tilted'] as const).map(secondLineStyle => ({
        layout,
        secondLineStyle,
      })),
    ),
  )('keeps reading order for $layout and $secondLineStyle', async options => {
    const root = await render({
      ...options,
      secondLineKey: 'shell.home',
      secondLineLang: 'en',
      tone: 'dark',
    });
    const inner = find(root, '.inner');
    expect(inner.classList.contains('stacked')).toBe(options.layout === 'stacked');
    expect(find(root, '.action').getAttribute('href')).toBe('/en/contact#contact-form');
    if (options.secondLineStyle === 'plain') {
      expect(find(root, '.statement .second').textContent.trim()).toBe('Home');
      expect(root.querySelector('.accent')).toBeNull();
    } else {
      const accent = find(root, '.accent');
      expect(inner.lastElementChild).toBe(accent);
      expect(accent.previousElementSibling?.classList).toContain('action');
      expect(accent.getAttribute('lang')).toBe('en');
      expect(accent.classList.contains('tilted')).toBe(options.secondLineStyle === 'accent-tilted');
    }
  });
  it('does not reserve an accent slot without a second line', async () => {
    const root = await render({ secondLineStyle: 'accent-tilted' });
    expect(root.querySelector('.accent, .second')).toBeNull();
    expect(find(root, '.inner').classList.contains('with-accent')).toBe(false);
  });
});

describe('Closing title wrapping and width defaults', () => {
  it('balances both title branches and leaves statement/accent width to the assigned track', () => {
    const scss = ['contact-cta.scss', 'contact-cta-closing.scss']
      .map(file => readFileSync(join(__dirname, file), 'utf8'))
      .join('\n');
    const headings = [...scss.matchAll(/h2 \{([^}]+)\}/g)]
      .map(match => match[1] ?? '')
      .filter(block => block.includes('text-headline') || block.includes('type-band-heading'));
    expect(headings).toHaveLength(2);
    for (const block of headings) {
      expect(block).toContain('text-balance');
      expect(block).toContain('wrap-anywhere');
    }
    expect(scss).not.toMatch(/max-w-measure|max-w-72/);
    expect(scss).toContain('flex-col items-start');
  });

  it.each([false, true])(
    'keeps long translated titles intact without editorial breaks, closing=%s',
    async configured => {
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          provideCoreTexts(),
          { provide: PublicModuleState, useValue: { publicActive: () => of(true) } },
          {
            provide: PAGE_FRAME_OPTIONS,
            useValue: configured
              ? {
                  closing: { titleKey: 'page.cta.title', layout: 'stacked' },
                }
              : {},
          },
        ],
      });
      await useLanguage('de');
      const title =
        'Ein Abschlusstitel mit genau achtzig Zeichen für schmale und breite Bildschirme ab';
      TestBed.inject(TranslocoService).setTranslation({ 'page.cta.title': title }, 'de', {
        merge: true,
      });
      const fixture = TestBed.createComponent(ContactCta);
      await settle(fixture);
      const root = fixture.nativeElement as HTMLElement;
      expect(find(root, 'h2').textContent).toBe(title);
      expect(find(root, 'section').getAttribute('aria-labelledby')).toBe(find(root, 'h2').id);
      expect(root.querySelector('h2 br')).toBeNull();
      expect(find(root, '.action').getAttribute('href')).toBe('/de/kontakt#contact-form');
    },
  );
});

describe('Closing band lead size and claim span', () => {
  it('marks the band only when the options are set', async () => {
    const plain = await render({ secondLineKey: 'shell.home', secondLineStyle: 'accent' });

    expect(find(plain, '.closing').hasAttribute('data-lead')).toBe(false);
    expect(find(plain, '.inner').hasAttribute('data-claim-span')).toBe(false);
    TestBed.resetTestingModule();

    const set = await render({
      secondLineKey: 'shell.home',
      secondLineStyle: 'accent',
      secondLineSpan: 3,
      leadSize: 'small',
    });

    expect(find(set, '.closing').getAttribute('data-lead')).toBe('small');
    expect(find(set, '.inner').getAttribute('data-claim-span')).toBe('3');
  });

  it('ignores the claim span without an accent style, and the equal split marks nothing', async () => {
    const root = await render({ secondLineKey: 'shell.home', secondLineSpan: 4 });

    expect(find(root, '.inner').hasAttribute('data-claim-span')).toBe(false);
    TestBed.resetTestingModule();

    const equal = await render({
      secondLineKey: 'shell.home',
      secondLineStyle: 'accent',
      secondLineSpan: 'equal',
    });

    expect(find(equal, '.inner').hasAttribute('data-claim-span')).toBe(false);
  });
});

describe('Closing band picture source', () => {
  it('keeps the URL-only branch and its responsive sizing when the key is blank', async () => {
    const lookup = jest.fn(() => of(null));
    const root = await render(
      {
        imageKey: ' ',
        imageUrl: '/static.webp',
        imageSrcset: '/static-small.webp 480w, /static.webp 960w',
        imageWidth: 960,
        imageHeight: 540,
      },
      lookup,
    );
    const image = find(root, '.closing > img');

    expect(root.querySelector('bx-picture')).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
    expect(image.getAttribute('src')).toBe('/static.webp');
    expect(image.getAttribute('srcset')).toBe('/static-small.webp 480w, /static.webp 960w');
    expect(image.getAttribute('width')).toBe('960');
    expect(image.getAttribute('height')).toBe('540');
    expect(image.getAttribute('loading')).toBe('lazy');
    expect(image.getAttribute('decoding')).toBe('async');
    expect(image.getAttribute('alt')).toBe('');
  });

  it('uses the shared decorative picture and never renders the URL while the key is resolving', async () => {
    const asked: string[] = [];
    let pendingFallback: boolean | undefined;
    const root = await render(
      { imageKey: ' closing-demo ', imageUrl: '/static.webp' },
      (key, locale) =>
        new Observable<MediaRef | null>(subscriber => {
          asked.push(`${key}:${locale}`);
          const timer = setTimeout(() => {
            pendingFallback = document.querySelector('img[src="/static.webp"]') !== null;
            subscriber.next({
              key,
              alt: 'Media metadata',
              variants: [{ url: '/keyed.webp', width: 640, height: 360, mime: 'image/webp' }],
            });
            subscriber.complete();
          });
          return () => clearTimeout(timer);
        }),
    );

    expect(asked).toEqual(['closing-demo:en']);
    expect(pendingFallback).toBe(false);
    expect(root.querySelector('.closing > img')).toBeNull();
    expect(root.querySelectorAll('bx-picture picture')).toHaveLength(1);
    expect(find(root, 'bx-picture').getAttribute('fit')).toBe('cover');
    expect(find(root, 'bx-picture img').getAttribute('src')).toBe('/keyed.webp');
    expect(find(root, 'bx-picture img').getAttribute('alt')).toBe('');
  });

  it.each([null, { key: 'closing-demo', alt: '', variants: [] }])(
    'renders no fallback for a key with no released image: %s',
    async reference => {
      const root = await render({ imageKey: 'closing-demo', imageUrl: '/static.webp' }, () =>
        of(reference),
      );
      expect(root.querySelectorAll('bx-picture')).toHaveLength(1);
      expect(root.querySelector('img')).toBeNull();
    },
  );
});

it('hides the default contact-form action while off, retaining a configured core-page action', async () => {
  const hidden = await render({}, undefined, false);
  expect(hidden.children).toHaveLength(0);
  TestBed.resetTestingModule();
  const localized = await render(
    { action: { path: 'kontakt/danke', labelKey: 'page.cta.action' } },
    undefined,
    false,
  );
  expect(localized.children).toHaveLength(0);
  TestBed.resetTestingModule();
  const custom = await render(
    { action: { path: 'legal-notice', labelKey: 'page.cta.action' } },
    undefined,
    false,
  );
  expect(custom.querySelector('a')?.getAttribute('href')).toBe('/en/legal-notice');
  TestBed.resetTestingModule();
  const project = await render({ component: ProjectClosing }, undefined, false);
  expect(find(project, 'bx-project-closing-test h2').textContent).toBe('Project closing');
  expect(find(project, 'bx-project-closing-test a').getAttribute('href')).toBe('/project');
});

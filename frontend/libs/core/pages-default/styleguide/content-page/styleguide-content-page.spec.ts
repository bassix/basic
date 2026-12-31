import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SiteApi } from '@basic/api';
import { provideTranslocoScope } from '@jsverse/transloco';
import { of } from 'rxjs';

import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { StyleguideContentOptions } from '../examples/styleguide-content-options';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideContentPage } from './styleguide-content-page';

@Component({
  imports: [StyleguideContentPage, StyleguideContentOptions],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-content-page /><bx-styleguide-content-options />',
})
class Host {}

async function render(
  lang: Parameters<typeof useLanguage>[0] = 'en',
  modules: readonly string[] = ['contact'],
): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideCoreTexts(),
      { provide: SiteApi, useValue: { get: () => of({ modules }) } },
    ],
  });
  await useLanguage(lang);
  const fixture = TestBed.createComponent(Host);

  await settle(fixture);
  await settle(fixture);

  return fixture.nativeElement as HTMLElement;
}

describe('StyleguideContentPage', () => {
  it('hides the Contact form examples while off and retains the project closing component', async () => {
    const root = await render('en', []);

    expect(root.querySelector('#content-page bx-contact-cta .band')).toBeNull();
    expect(
      root.querySelector('[data-testid="closing-gradient-example"] bx-contact-cta section'),
    ).toBeNull();
    expect(
      find(root, '[data-testid="closing-component-example"] .closing').getAttribute('aria-label'),
    ).toBe("Let's talk");
    expect(root.querySelectorAll('bx-styleguide-project-closing')).toHaveLength(1);
  });

  it.each([
    ['en', 'Services'],
    ['de', 'Dienstleistungen'],
    ['pl', 'Usługi'],
    ['fr', 'Services'],
    ['es', 'Servicios'],
    ['nl', 'Diensten'],
    ['it', 'Servizi'],
  ] as const)('uses the translated section as the demo eyebrow in %s', async (lang, label) => {
    const root = await render(lang);
    const eyebrows = ['default', 'compact', 'beside'].map(variant =>
      find(root, `[data-testid="compact-head-${variant}"] .eyebrow`).textContent?.trim(),
    );

    expect(eyebrows).toEqual([label, label, label]);
  });

  it('scopes the compact head and configured closing example without changing the default example', async () => {
    const root = await render();
    const ids = Array.from(root.querySelectorAll('bx-contact-cta h2'), title => title.id);
    expect(new Set(ids).size).toBe(4);
    const compact = find(root, '#content-page-compact');
    expect(
      find(compact, '[data-testid="compact-head-compact"] bx-breadcrumbs').getAttribute(
        'data-density',
      ),
    ).toBe('compact');
    expect(
      find(compact, '[data-testid="compact-head-compact"]').getAttribute('data-media-stacked'),
    ).toBe('compact');
    expect(
      find(compact, '[data-testid="compact-head-compact"]').getAttribute('data-media-frame'),
    ).toBe('rounded');
    expect(
      find(compact, '[data-testid="compact-head-default"]').getAttribute('data-media-stacked'),
    ).toBeNull();
    expect(
      find(compact, '[data-testid="compact-head-img"]').getAttribute('data-media-stacked'),
    ).toBe('compact');
    expect(find(compact, '[data-testid="compact-head-img"] img[hero]').tagName).toBe('IMG');
    expect(find(compact, '.inner[data-claim-span="3"]').classList).toContain('with-accent');
    expect(compact.querySelectorAll('.example-caption')).toHaveLength(8);
    expect(
      find(compact, '[data-testid="closing-gradient-example"] bx-contact-cta').getAttribute(
        'data-closing',
      ),
    ).toBe('dark-gradient');
    const legal = find(compact, '[data-testid="legal-frame-options"] .legal');
    expect(legal.classList).toContain('content-edge');
    expect(legal.classList).toContain('small-body');
    expect(compact.querySelector('[data-testid="legal-frame-options"] h1')).toBeNull();
    expect(
      find(compact, '[data-testid="closing-component-example"] .closing').getAttribute(
        'aria-label',
      ),
    ).toBe("Let's talk");
    expect(compact.querySelectorAll('bx-styleguide-project-closing')).toHaveLength(1);
    expect(
      find(compact, '[data-testid="closing-component-example"] .closing').getAttribute(
        'data-padding',
      ),
    ).toBe('none');
    expect(find(compact, '.inner').classList).toContain('stacked');
    expect(find(compact, '.accent').textContent).toContain('Reduce breadcrumb spacing');
    expect(find(compact, 'bx-contact-cta h2').textContent?.length).toBeGreaterThanOrEqual(80);
    expect(find(root, '#content-page bx-contact-cta .band h2').textContent).toBe("Let's talk");
  });

  it('has a heading, a "When to use" line, the four pieces of a page and notes', async () => {
    const root = await render();
    const section = find(root, 'bx-styleguide-section > section#content-page');

    expect(section.querySelector('h2')?.textContent.trim()).toBe('Content page');
    expect(section.querySelector('.when')?.textContent.trim().length).toBeGreaterThan(20);
    expect(section.querySelectorAll('bx-page-head, bx-rich-text, bx-contact-cta')).toHaveLength(3);
    expect(section.querySelectorAll('bx-page-card')).toHaveLength(3);
    expect(section.querySelectorAll('bx-styleguide-notes li')).toHaveLength(3);
    // the example is inside the guide's page, so its head is not a second first-level heading
    expect(section.querySelector('h1')).toBeNull();
    expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    const compact = find(root, '#content-page-cards-compact');
    expect(compact.querySelectorAll('bx-page-card .compact')).toHaveLength(3);
    expect(compact.querySelector('.image, .more')).toBeNull();
  });
});

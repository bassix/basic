import { Component, Injectable } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import {
  type Translation,
  type TranslocoLoader,
  provideTransloco,
  provideTranslocoScope,
} from '@jsverse/transloco';

import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideTemplates } from './styleguide-templates';

@Injectable()
class CoreTexts implements TranslocoLoader {
  public getTranslation(): Promise<Translation> {
    return import('@basic/i18n/en/core.json').then(module => module.default as Translation);
  }
}

@Component({
  imports: [StyleguideTemplates],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-templates />',
})
class Host {}

async function render(
  url = '/en/styleguide',
): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: ':lang/styleguide', component: Host }]),
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });
  const fixture = TestBed.createComponent(Host);

  await TestBed.inject(Router).navigateByUrl(url);
  await settle(fixture);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('StyleguideTemplates', () => {
  it('gives every section a heading, a "When to use" line, an example and collapsible code', async () => {
    const { root } = await render();

    for (const section of root.querySelectorAll<HTMLElement>('bx-styleguide-section > section')) {
      expect(find(section, 'h2').textContent.trim().length).toBeGreaterThan(3);
      expect(find(section, '.when').textContent.trim().length).toBeGreaterThan(20);
      expect(find(section, '.example').children.length).toBeGreaterThan(0);
      expect(find(section, 'details pre code').textContent.length).toBeGreaterThan(20);
    }
    for (const notes of root.querySelectorAll('bx-styleguide-notes')) {
      expect(notes.querySelectorAll('li').length).toBeGreaterThanOrEqual(3);
    }

    expect(root.textContent).not.toMatch(/styleguide\.templates\./);
  });

  it('demonstrates the account section with a current entry, Privacy and sign-out', async () => {
    const { root } = await render();
    const section = find(root, '#account-layout');
    expect(find(section, '[aria-current="page"]').textContent).toContain('Security');
    expect(find(section, 'bx-navigation').textContent).toContain('Privacy');
    expect(find(section, '[data-navigation-row] button').textContent).toContain('Sign out');
    expect(section.querySelector('h1')).toBeNull();
  });

  it('shows the hero section with a short name and a 12-character name on one heading each', async () => {
    const { root } = await render();
    const names = Array.from(root.querySelectorAll('#templates bx-hero-section .heading')).map(
      heading => heading.textContent.trim(),
    );

    expect(names).toEqual(['Ada', 'Maximiliano1']);
    expect(names[1]).toHaveLength(12);
  });

  it('shows the content section with the text on the left and on the right', async () => {
    const { root } = await render();
    const sides = Array.from(root.querySelectorAll('#templates-content bx-content-section')).map(
      section => section.getAttribute('data-text-side'),
    );

    expect(sides).toEqual(['left', 'right']);
  });

  it('keeps the query string on the demo tile link', async () => {
    const { root } = await render('/en/styleguide?x=1');

    expect(find(root, '#templates-tiles bx-tile a.link').getAttribute('href')).toBe(
      '/en/styleguide/templates?x=1',
    );
  });

  it('shows three tiles in a list, the first and the third linking to the style guide in the language', async () => {
    const { root } = await render();
    const tiles = Array.from(root.querySelectorAll('#templates-tiles bx-tile'));

    expect(tiles.map(tile => find(tile as HTMLElement, '.heading').textContent.trim())).toEqual([
      'News',
      'Contact',
      'Admin',
    ]);
    expect(
      Array.from(root.querySelectorAll('#templates-tiles a.link')).map(link =>
        link.getAttribute('href'),
      ),
    ).toEqual(['/en/styleguide/templates', '/en/styleguide/templates']);
    expect(find(root, '#templates-tiles .linked a.link').getAttribute('aria-label')).toBe(
      'Read more',
    );
  });

  it('keeps the heading levels in order: the tiles sit directly below the h2 of their section', async () => {
    const { root } = await render();
    const section = find(root, '#templates-tiles');

    expect(find(section, '.frame').querySelectorAll('h3, h4')).toHaveLength(0);
    expect(
      Array.from(section.querySelectorAll('bx-tile .heading')).map(heading =>
        heading.getAttribute('aria-level'),
      ),
    ).toEqual(['3', '3', '3']);
  });
});

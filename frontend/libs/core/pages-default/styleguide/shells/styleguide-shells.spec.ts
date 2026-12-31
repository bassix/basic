import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { AUTH_SLOTS, StyleguideShells } from './styleguide-shells';

@Component({
  imports: [StyleguideShells],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-shells />',
})
class Host {}

async function render(
  url?: string,
): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), provideRouter([{ path: ':lang/styleguide', component: Host }])],
  });
  await useLanguage();

  if (url !== undefined) {
    await TestBed.inject(Router).navigateByUrl(url);
  }

  const fixture = TestBed.createComponent(Host);
  const update = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    await frame();
    fixture.detectChanges();
  };

  await update();
  await update();

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const section = (root: HTMLElement, anchor: string): HTMLElement =>
  find(root, `bx-styleguide-section > section#${anchor}`);
const names = (rows: NodeListOf<Element>): string[] =>
  Array.from(rows).map(row => row.querySelector('th')?.textContent?.trim() ?? '');

describe('StyleguideShells', () => {
  it('gives the auth shell a section with a heading, a "When to use" line, an example, code and notes, and shows no admin shell', async () => {
    const { root } = await render();

    expect(Array.from(root.querySelectorAll('section[id]')).map(item => item.id)).toEqual([
      'shells-auth',
    ]);

    for (const anchor of ['shells-auth']) {
      const item = section(root, anchor);

      expect(item.querySelector('h2')?.textContent?.trim().length).toBeGreaterThan(3);
      expect(item.querySelector('.when')?.textContent?.trim().length).toBeGreaterThan(20);
      expect(item.querySelector('.example')?.children.length).toBeGreaterThan(0);
      expect(item.querySelector('details pre code')).not.toBeNull();
      expect(item.querySelectorAll('bx-styleguide-notes li').length).toBeGreaterThanOrEqual(3);
    }
  });

  it('shows no missing translation: no text of the part is a raw key', async () => {
    const { root } = await render();

    expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
  });

  it('uses no main, banner or contentinfo landmark in the examples: the page has its own', async () => {
    const { root } = await render();

    expect(
      root.querySelector('main, [role="main"], [role="banner"], [role="contentinfo"]'),
    ).toBeNull();
    expect(root.querySelectorAll('[data-testid="auth-shell"] nav')).toHaveLength(0);
  });

  it('lists the slots of the auth shell and fills them in the example: brand, heading, form, two links', async () => {
    const { root } = await render();
    const shell = find(root, '[data-testid="auth-shell"]');

    expect(names(root.querySelectorAll('[data-testid="auth-slots"] tbody tr'))).toEqual([
      'Brand',
      'Heading',
      'Body',
      'Links',
    ]);
    expect(AUTH_SLOTS).toHaveLength(4);
    expect(find(shell, '.heading h4').textContent).toBe('Sign in');
    expect(shell.querySelectorAll('.body input')).toHaveLength(2);
    expect(
      Array.from(shell.querySelectorAll('.links a')).map(link => link.textContent?.trim()),
    ).toEqual(['Help', 'Privacy']);
  });
});

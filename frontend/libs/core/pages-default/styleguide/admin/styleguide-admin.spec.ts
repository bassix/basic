import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ApplicationRef, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { type Locale } from '@basic/i18n';
import { TranslocoService, provideTranslocoScope } from '@jsverse/transloco';

import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { ADMIN_MODES, ADMIN_STATES, ADMIN_VARIANTS, StyleguideAdmin } from './styleguide-admin';

const PAGE = '/en/styleguide/templates';
const ADMIN_SECTIONS = [...ADMIN_VARIANTS, 'layout'].map(key => ({ anchor: `admin-${key}` }));

@Component({
  imports: [StyleguideAdmin],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-admin [variants]="variants" /><bx-styleguide-admin layout />',
})
class Host {
  public readonly variants = ADMIN_VARIANTS;
}

@Component({ template: '' })
class Empty {}

async function render(locale: Locale = 'en'): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([
        { path: ':lang/styleguide/templates', component: Host },
        { path: '**', component: Empty },
      ]),
    ],
  });
  await useLanguage(locale);
  await TestBed.inject(Router).navigateByUrl(`/${locale}/styleguide/templates`);

  const fixture = TestBed.createComponent(Host);

  for (let round = 0; round < 2; round++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await frame();
    fixture.detectChanges();
  }

  return fixture.nativeElement as HTMLElement;
}

const section = (root: HTMLElement, anchor: string): HTMLElement =>
  find(root, `bx-styleguide-section > section#${anchor}`);
const stages = (root: HTMLElement, variant: string): HTMLElement[] =>
  Array.from(section(root, `admin-${variant}`).querySelectorAll<HTMLElement>('.stage'));
const texts = (elements: Iterable<Element>): string[] =>
  Array.from(elements, element => element.textContent?.replace(/\s+/g, ' ').trim() ?? '');

// Each test renders a full style guide page (all variants of the section); that takes about 0.5 s on an idle machine and
// exceeded the default 5 s under parallel CI load (#461). A per-file limit, not a global raise (docs/ci.md).
jest.setTimeout(20_000);

describe('StyleguideAdmin', () => {
  it('gives the variants and the layout a section with heading, "When to use", example, code and a note', async () => {
    const root = await render();

    expect(Array.from(root.querySelectorAll('section[id]'), item => item.id)).toEqual(
      ADMIN_SECTIONS.map(item => item.anchor),
    );

    for (const { anchor } of ADMIN_SECTIONS) {
      const item = section(root, anchor);

      expect(item.querySelector('h2')?.textContent?.trim().length).toBeGreaterThan(3);
      expect(item.querySelector('.when')?.textContent?.trim().length).toBeGreaterThan(20);
      expect(item.querySelector('details pre code')?.textContent?.length).toBeGreaterThan(20);
      expect(item.querySelectorAll('bx-styleguide-notes li').length).toBeGreaterThanOrEqual(1);
    }
  });

  it('shows every variant once in the light and once in the dark scheme, with the same content', async () => {
    const root = await render();

    for (const variant of ADMIN_VARIANTS) {
      const [light, dark] = stages(root, variant);

      expect([light?.dataset['scheme'], dark?.dataset['scheme']]).toEqual(['light', 'dark']);
      expect(light?.getAttribute('style')).toContain('--bx-');
      expect(light?.getAttribute('style')).not.toBe(dark?.getAttribute('style'));
      expect(light?.querySelector('.scheme')?.textContent).toBe('Light');
      expect(dark?.querySelector('.scheme')?.textContent).toBe('Dark');
      expect(
        texts(light?.querySelectorAll('*:not(.scheme)') ?? []).join('').length,
      ).toBeGreaterThan(10);
      expect(light?.querySelectorAll('*').length).toBe(dark?.querySelectorAll('*').length);
    }
  });

  it('shows a folded first-visit hint and an opened hint in each scheme', async () => {
    const root = await render();
    for (const stage of stages(root, 'hint')) {
      expect(
        Array.from(stage.querySelectorAll('[role="note"]'), panel => (panel as HTMLElement).hidden),
      ).toEqual([true, false]);
      expect(
        Array.from(stage.querySelectorAll('.toggle'), toggle =>
          toggle.getAttribute('aria-expanded'),
        ),
      ).toEqual(['false', 'true']);
    }
  });

  it('names every invitation state with its own word in a badge, in both schemes', async () => {
    const root = await render();

    for (const stage of stages(root, 'states')) {
      expect(texts(stage.querySelectorAll('bx-badge'))).toEqual([
        'Pending',
        'Invitation expired',
        'Invitation revoked',
        'Invitation invalidated',
        'Delivery failed',
        'Active',
        'Deactivated',
      ]);
      expect(
        Array.from(stage.querySelectorAll('bx-badge'), badge => badge.getAttribute('data-tone')),
      ).toEqual(ADMIN_STATES.map(state => state.tone));
    }
  });

  it('shows the 403 notice with only the explanation and a link back, no data placeholder', async () => {
    const root = await render();

    for (const stage of stages(root, 'forbidden')) {
      const notice = find(stage, '.forbidden');

      expect(Array.from(notice.children, child => child.tagName)).toEqual(['H3', 'P', 'BX-LINK']);
      expect(find(notice, 'a').getAttribute('href')).toBe(`${PAGE}#admin-forbidden`);
      expect(notice.querySelector('bx-skeleton, table, input, dl, ul')).toBeNull();
    }
  });

  it('stacks the light and dark table so each shows at the width it needs, with a cue where it scrolls', async () => {
    const root = await render();

    expect(
      ADMIN_VARIANTS.filter(variant =>
        section(root, `admin-${variant}`).querySelector('.stages')?.classList.contains('stacked'),
      ),
    ).toEqual(['tableHeader', 'sidebarEntry', 'palette']);
    expect(texts(section(root, 'admin-tableHeader').querySelectorAll('.cue'))).toEqual([
      'On a narrow screen the table scrolls sideways.',
      'On a narrow screen the table scrolls sideways.',
    ]);
  });

  it('keeps a click on a table row link on the style guide', async () => {
    const root = await render();
    const link = find<HTMLAnchorElement>(
      root,
      '#admin-tableHeader .stage[data-scheme="light"] a.row-link',
    );

    expect(link.getAttribute('href')).toBe(PAGE);

    link.click();
    await new Promise(resolve => setTimeout(resolve));

    expect(TestBed.inject(Router).url).toBe(PAGE);
  });

  it('gives the blocked action its reason as text and keeps the action disabled', async () => {
    const root = await render();

    for (const stage of stages(root, 'blocked')) {
      expect(find<HTMLButtonElement>(stage, 'button').disabled).toBe(true);
      expect(find(stage, '.reason').textContent).toContain('At least one active administrator');
    }
  });

  it('embeds the admin layout without a second main or h1, and only the style guide link is current', async () => {
    const root = await render();
    const layout = find(section(root, 'admin-layout'), '[data-testid="admin-layout"]');

    expect(root.querySelector('main, h1, bx-skip-link')).toBeNull();
    expect(find(layout, '.phone-title').textContent).toBe('Style guide');
    expect(find(layout, '.breadcrumbs').textContent).toContain('Start page');
    expect(find(layout, '.page-header .page-actions').textContent).toContain('Contact');
    expect(find(layout, 'header bx-avatar').getAttribute('data-size')).toBe('sm');
    expect(find(layout, '.main h4').textContent).toBe('Style guide');
    expect(texts(layout.querySelectorAll('.sidebar a'))).toEqual([
      'Style guide',
      'Start page',
      'Contact',
    ]);
    expect(texts(layout.querySelectorAll('.sidebar a[aria-current="page"]'))).toEqual([
      'Style guide',
    ]);
  });

  it('shows distinct Structure stages with one selected page and its details in both schemes', async () => {
    const root = await render();
    const reference = find(section(root, 'admin-layout'), '.side-panel-reference');
    expect(find(reference, 'h3').textContent).toBe('Side panel');
    expect(find(reference, '.text').textContent).toContain(
      'sticky offset below the page header or the dialog’s own scroll area',
    );
    expect(find(reference, '.text').textContent).toContain(
      'The Structure screen shows the bounded variants.',
    );
    for (const scheme of ['light', 'dark']) {
      const stages = reference.querySelectorAll<HTMLElement>(`[data-scheme="${scheme}"]`);
      expect(texts(Array.from(stages, stage => find(stage, 'h4')))).toEqual([
        'Page workspace',
        'Inside a dialog',
        'Narrow layout',
      ]);
      const frames = Array.from(stages, stage => find(stage, '[data-panel-example]'));
      expect(frames.map(item => item.dataset['panelExample'])).toEqual([
        'page',
        'dialog',
        'narrow',
      ]);
      expect(frames.map(item => item.classList.contains('dialog-frame'))).toEqual([
        false,
        true,
        false,
      ]);
      expect(frames.map(item => item.classList.contains('narrow-frame'))).toEqual([
        false,
        false,
        true,
      ]);
      for (const [index, frame] of frames.entries()) {
        expect(frame.getAttribute('role')).toBe('region');
        expect(frame.hasAttribute('tabindex')).toBe(false);
        expect(texts(frame.querySelectorAll('.panel-row .page-title'))).toEqual([
          'Start page',
          'Services',
          'Contact',
        ]);
        expect(texts(frame.querySelectorAll('.panel-row bx-badge'))).toEqual([
          'Published',
          'Draft',
          'Published',
        ]);
        const selected = frame.querySelectorAll('.panel-rows [aria-current="true"]');
        expect(selected).toHaveLength(1);
        expect(find(selected[0] as HTMLElement, '.page-title').textContent).toBe('Services');
        const workspace = find(frame, '.panel-workspace');
        expect(workspace.classList.contains('narrow-workspace')).toBe(index === 2);
        // Reading order stays tree, then preview (approved draft section 4, 390 px).
        expect(Array.from(workspace.children, child => child.className)).toEqual([
          'panel-rows',
          'panel-inspector',
        ]);
        const panel = find(workspace, ':scope > .panel-inspector');
        expect(panel.hasAttribute('tabindex')).toBe(false);
        expect(find(panel, '[role="heading"]').textContent.trim()).toBe('Page details: Services');
        expect(texts(panel.querySelectorAll('dd'))).toEqual(['Services', '/services', 'Draft']);
        expect(texts(panel.querySelectorAll('button'))).toEqual(['Open', 'Edit']);
        expect(texts(panel.querySelectorAll('.actions > bx-button'))).toEqual(['Open', 'Edit']);
        const dialog = frame.querySelector('dialog');
        expect(dialog !== null).toBe(index === 1);
        if (dialog) {
          expect(dialog.open).toBe(true);
          expect(find(dialog, 'header h5').textContent.trim()).toBe('Structure');
          expect(find(dialog, '.dialog-body .panel-workspace')).toBe(workspace);
          expect(texts(dialog.querySelectorAll('footer button'))).toEqual(['Close']);
        }
      }
    }
    expect(find(section(root, 'admin-layout'), 'details code').textContent).toContain(
      'xl:side-panel',
    );
  });

  it('uses the shared sticky panel without clipping and keeps narrow panels in document flow', () => {
    // JSDOM does not lay out grids; the token build test also checks these compiled CSS declarations.
    const scss = readFileSync(join(__dirname, 'styleguide-admin-panel.scss'), 'utf8');
    expect(scss).toMatch(/\.panel-workspace\s*\{\s*@apply[^;]*\bgrid-cols-2\b[^;]*;/);
    expect(scss).toMatch(/&\.narrow-workspace\s*\{\s*@apply grid-cols-1;/);
    const inspector = /\.panel-inspector\s*\{\s*(@apply[^;]+;)/.exec(scss)?.[1];
    expect(inspector).toBeDefined();
    expect(inspector).toMatch(/\bside-panel\b/);
    expect(scss).toMatch(
      /\.panel-inspector\s*\{\s*@apply[^;]*\bside-panel;\s*@apply max-h-none overflow-visible;/,
    );
    expect(scss).toMatch(/\.narrow-workspace \.panel-inspector\s*\{\s*@apply static;/);
    expect(scss).not.toMatch(/\b(?:h-96|overflow-y-auto|side-panel-(?:dialog-)?scrollport)\b/);
  });

  it('shows only the variants it is given, and the layout only when asked', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
    await useLanguage('en');

    const fixture = TestBed.createComponent(StyleguideAdmin);

    fixture.componentRef.setInput('variants', ['forbidden']);
    fixture.detectChanges();
    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;

    expect(Array.from(root.querySelectorAll('section[id]'), item => item.id)).toEqual([
      'admin-forbidden',
    ]);
  });

  it('switches the layout example between the three modes and lists each with its width and pages', async () => {
    const root = await render();
    const layout = find(section(root, 'admin-layout'), '[data-testid="admin-layout"]');
    const radios = Array.from(
      section(root, 'admin-layout').querySelectorAll<HTMLInputElement>('bx-radio-group input'),
    );

    expect(radios.map(radio => radio.value)).toEqual([...ADMIN_MODES]);
    expect(find(layout, '.page').dataset['mode']).toBe('workspace');

    radios[0]?.click();
    await new Promise(resolve => setTimeout(resolve));
    TestBed.inject(ApplicationRef).tick();

    expect(find(layout, '.page').dataset['mode']).toBe('reading');

    const rows = root.querySelectorAll('[data-testid="admin-modes"] tbody tr');

    expect(texts(Array.from(rows, row => row.querySelector('th') as Element))).toEqual([
      'Reading',
      'Form',
      'Workspace',
    ]);
    expect(texts(rows[1]?.querySelectorAll('td') ?? [])[0]).toContain('960 px');
  });

  it.each<Locale>(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'])(
    'shows no raw key in %s',
    async locale => {
      const root = await render(locale);

      expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
      const catalog = TestBed.inject(TranslocoService);
      const reference = find(root, '.side-panel-reference');
      const labels = ['page', 'dialog', 'narrow'].map(key =>
        catalog.translate<string>(`styleguide.admin.sidePanel.${key}`),
      );
      expect(texts(reference.querySelectorAll('h4'))).toEqual([...labels, ...labels]);
      expect(find(reference, 'h3').textContent).toBe(
        catalog.translate('styleguide.admin.sidePanel.title'),
      );
      const guidance = catalog.translate<string>('styleguide.admin.sidePanel.when');
      expect(guidance.trim().length).toBeGreaterThan(0);
      expect(find(reference, 'p.text').textContent).toBe(guidance);
    },
  );
});

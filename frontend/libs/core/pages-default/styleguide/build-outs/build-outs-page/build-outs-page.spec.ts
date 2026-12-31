import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { DeferBlockBehavior, DeferBlockState, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import english from '@basic/i18n/en/styleguide.json';
import { TranslocoService, type Translation } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { ADMIN } from '../../../../features/admin-language/admin-translation-loader';
import { polyfillDialog } from '../../../../testing/dialog';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';
import { styleguideRoutes } from '../../styleguide-catalogue';
import { STYLEGUIDE_SCOPE } from '../../styleguide-texts';
import { BUILD_OUT_SECTIONS } from '../build-out-sections';
import { examplePalette } from '../palette-data';

import { BuildOutsPage } from './build-outs-page';

async function render() {
  TestBed.configureTestingModule({
    deferBlockBehavior: DeferBlockBehavior.Manual,
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      provideCoreTexts(),
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(BuildOutsPage);
  await settle(fixture);
  for (const block of await fixture.getDeferBlocks()) await block.render(DeferBlockState.Complete);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root };
}
function button(root: ParentNode, text: string): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find(
    item => item.textContent?.trim() === text,
  );
  if (!found) throw new Error('Missing button: ' + text);
  return found;
}

describe('Build-outs', () => {
  beforeAll(polyfillDialog);
  it('updates projected examples when the style guide scope loads after the first render', async () => {
    const loader = typeof STYLEGUIDE_SCOPE === 'object' ? STYLEGUIDE_SCOPE.loader : undefined;
    if (!loader) throw new Error('Missing style guide loader');
    let complete: (texts: Translation) => void = () => {
      throw new Error('Missing delayed loader');
    };
    const pending = new Promise<Translation>(resolve => {
      complete = resolve;
    });
    const delayed = jest.spyOn(loader, 'en').mockReturnValue(pending);
    try {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          provideRouter([]),
          provideCoreTexts(),
          styleguideRoutes.find(route => route.path === 'build-outs')?.providers ?? [],
        ],
      });
      await useLanguage();
      const texts = TestBed.inject(TranslocoService);
      await firstValueFrom(
        texts.selectTranslate('modules.cancel', {}, { scope: 'admin', loader: ADMIN }),
      );
      const fixture = TestBed.createComponent(BuildOutsPage);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      expect(delayed).toHaveBeenCalled();
      expect(root.textContent).not.toContain('styleguide.buildOuts.');
      complete(english);
      await settle(fixture);
      expect(root.textContent).not.toContain('styleguide.');
      expect(root.textContent).not.toContain('admin.modules.');
      expect(root.querySelector('bx-module-card')?.textContent).toContain('Services');
      expect(root.querySelector('bx-module-card')?.textContent).toContain('Nothing.');
    } finally {
      complete(english);
      delayed.mockRestore();
    }
  });
  it('keeps section documentation after initially collapsed code, and omits later steps', async () => {
    const { root } = await render();
    expect(root.querySelector('.intro')?.textContent).toContain(
      'This style guide is for signed-in staff.',
    );
    expect(root.querySelector('.intro')?.textContent).toContain('libs/project/pages/routes.ts');
    expect(
      [...root.querySelectorAll('bx-styleguide-section > section')].map(item => item.id),
    ).toEqual(BUILD_OUT_SECTIONS.map(item => item.anchor));
    for (const item of root.querySelectorAll('bx-styleguide-section > section')) {
      expect(item.querySelector('details')?.open).toBe(false);
      expect(item.querySelector('details + .documentation a')?.getAttribute('href')).toContain(
        'docs/extension-points.md#',
      );
    }
    expect(root.querySelector('#build-outs-shell-replacement')).toBeNull();
    expect(root.querySelector('#build-outs-shared-contacts')).toBeNull();
  });
  it('switches the preview module with confirmation, filters the eight-column list and writes no admin request', async () => {
    const { fixture, root } = await render();
    const previews = root.querySelectorAll('bx-build-out-module-demo');
    const preview = previews[0];
    if (!preview) throw new Error('Missing preview');
    expect(preview.querySelector('bx-build-out-services-demo')).toBeNull();
    expect(preview.querySelector('bx-module-card')?.textContent).toContain('Nothing.');
    preview.querySelector<HTMLInputElement>('[role=switch]')?.click();
    await settle(fixture);
    expect(preview.querySelector('dialog')?.open).toBe(true);
    button(preview.querySelector('dialog') ?? preview, 'Switch on').click();
    await settle(fixture);
    expect(preview.querySelector('dialog')?.open).toBe(false);
    expect(preview.querySelector('bx-module-card')?.textContent).toContain(
      'The Services page and its navigation entry.',
    );
    expect(previews[1]?.querySelector('bx-build-out-services-demo')).toBeNull();
    expect(preview.querySelectorAll('thead th')).toHaveLength(8);
    const filters = preview.querySelectorAll('select');
    const choose = async (index: number, value: string): Promise<void> => {
      const select = filters[index];
      if (!select) throw new Error('Missing filter');
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await settle(fixture);
    };
    await choose(0, 'web');
    await choose(1, 'live');
    expect(preview.querySelector('[bar-status][role="status"]')?.textContent?.trim()).toBe(
      '1 service',
    );
    await choose(0, 'operations');
    await choose(1, 'planned');
    expect(preview.querySelector('bx-empty-state')?.textContent).toContain(
      'No service matches the filters',
    );
    preview.querySelector<HTMLInputElement>('[role=switch]')?.click();
    await settle(fixture);
    button(preview.querySelector('dialog') ?? preview, 'Switch off').click();
    await settle(fixture);
    expect(preview.querySelector('bx-build-out-services-demo')).toBeNull();
    expect(preview.querySelector('nav')).toBeNull();
    expect(preview.querySelector('bx-module-card')?.textContent).toContain('Nothing.');
    TestBed.inject(HttpTestingController).expectNone(request => request.url.includes('/admin/'));
  });
  it('keeps consent independent between schemes and removes a permitted preview on withdrawal and reset', async () => {
    const { fixture, root } = await render();
    const cookie = document.cookie;
    const examples = root.querySelectorAll('bx-build-out-consent-demo');
    const first = examples[0];
    if (!first) throw new Error('Missing consent example');
    button(first, 'Accept all').click();
    await settle(fixture);
    expect(first.querySelector('[role="status"]')?.textContent).toContain(
      'Video permitted in this example.',
    );
    expect(examples[1]?.querySelector('bx-external-media')).not.toBeNull();
    button(first, 'Necessary only').click();
    await settle(fixture);
    expect(first.querySelector('bx-external-media')).not.toBeNull();
    button(first, 'Load video').click();
    await settle(fixture);
    button(first, 'Reset example').click();
    await settle(fixture);
    expect(first.querySelector('[role="status"]')).toBeNull();
    expect(first.querySelector('iframe')).toBeNull();
    expect(document.cookie).toBe(cookie);
    TestBed.inject(HttpTestingController).expectNone(request => /youtube|vimeo/.test(request.url));
  });
  it('keeps independent tab selection and does not change the document or site languages', async () => {
    const languages = [...SUPPORTED_LOCALES];
    const documentLanguage = document.documentElement.lang;
    const { fixture, root } = await render();
    const tabs = root.querySelectorAll('bx-build-out-deferred-demo');
    const details = tabs[0]?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1];
    details?.click();
    await settle(fixture);
    expect(details?.getAttribute('aria-selected')).toBe('true');
    expect(tabs[1]?.querySelector('[role="tab"]')?.getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('bx-build-out-language-demo bx-language-menu')).toBeNull();
    expect(root.querySelector('bx-build-out-language-demo bx-language-switch')).toBeNull();
    const language = root.querySelector('bx-build-out-language-demo');
    expect(language?.querySelector('section')?.getAttribute('role')).toBe('group');
    expect(language?.querySelector('bx-public-footer')?.hasAttribute('inert')).toBe(true);
    expect([...root.querySelectorAll('.stage')].map(stage => stage.getAttribute('role'))).toEqual(
      Array(10).fill('group'),
    );
    expect(language?.querySelector('bx-operator-block')?.textContent).toContain('Example Operator');
    expect(language?.querySelector('bx-operator-block')?.textContent).toContain('Meßweg 7');
    expect(language?.querySelector('bx-operator-block')?.textContent).toContain('41542 Dormagen');
    expect(
      language?.querySelector('bx-public-header > header bx-navigation')?.textContent,
    ).toContain('Contact');
    expect(
      language?.querySelector('bx-public-footer a[href="/en/legal-notice"]')?.textContent,
    ).toContain('Legal notice');
    expect(
      language?.querySelector('bx-public-footer a[href="/en/privacy"]')?.textContent,
    ).toContain('Privacy');
    expect(root.querySelectorAll('bx-motion-pause')).toHaveLength(1);
    expect(root.querySelectorAll('bx-motion-examples bx-motion')).toHaveLength(12);
    expect(
      root.querySelectorAll('bx-motion-examples bx-motion[data-motion-control-mode="none"]'),
    ).toHaveLength(12);
    expect(root.querySelectorAll('bx-motion .controls')).toHaveLength(0);
    expect(root.querySelectorAll('bx-motion-examples .ticker')).toHaveLength(4);
    expect(root.querySelector('bx-motion-examples .viewport')).toBeNull();
    expect(root.querySelector('bx-motion-examples [tabindex="0"]')).toBeNull();
    expect(SUPPORTED_LOCALES).toEqual(languages);
    expect(document.documentElement.lang).toBe(documentLanguage);
  });
  it('calculates passing pairs in both schemes without populating global categories', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const palette = examplePalette(scheme);
      expect(palette).toHaveLength(6);
      expect(palette.every(color => color.ratio >= 4.5)).toBe(true);
    }
    expect(document.documentElement.style.getPropertyValue('--bx-cat-1')).toBe('');
  });
});

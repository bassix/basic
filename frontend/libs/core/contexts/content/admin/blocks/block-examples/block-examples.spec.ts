import { DOCUMENT } from '@angular/common';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  BLOCK_SAMPLE_ASSETS,
  BlockRegistry,
  BlockSamples,
  BUNDLED_BLOCK_SAMPLE_ASSETS,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminHints } from '@basic/features/admin-layout';
import { SUPPORTED_LOCALES } from '@basic/i18n';

import { TEST_BLOCK_SAMPLE_ASSETS } from '../../../../../testing/block-sample-assets';
import { find } from '../../../../../testing/dom';
import { settle } from '../../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../../testing/texts';

import { BlockExamples } from './block-examples';

describe('BlockExamples', () => {
  let fixture: ComponentFixture<BlockExamples>;
  let root: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: AdminSession, useValue: { me: () => ({ id: 'examples-account' }) } },
        { provide: BLOCK_SAMPLE_ASSETS, useValue: TEST_BLOCK_SAMPLE_ASSETS },
      ],
    });
    TestBed.inject(DOCUMENT).defaultView?.localStorage.clear();
    await useLanguage();
  });

  async function render(): Promise<void> {
    fixture = TestBed.createComponent(BlockExamples);
    fixture.componentRef.setInput('locale', 'en');
    await settle(fixture);
    root = fixture.nativeElement as HTMLElement;
  }

  async function open(): Promise<void> {
    find<HTMLButtonElement>(root, '.toggle').click();
    await settle(fixture);
  }

  async function select(type: string): Promise<void> {
    const field = find<HTMLSelectElement>(root, 'select');
    field.value = type;
    field.dispatchEvent(new Event('change'));
    await settle(fixture);
  }

  it('mounts no preview while folded, shows Text first, retains selection and content language, and restores focus on Hide', async () => {
    await render();
    expect(root.querySelector('bx-block-sample-preview')).toBeNull();
    await open();
    expect(find<HTMLSelectElement>(root, 'select').value).toBe('text');
    expect(root.querySelectorAll('bx-blocks')).toHaveLength(1);
    expect(find(root, 'bx-block-preview-frame').getAttribute('data-width')).toBe('available');
    expect(root.textContent).toContain('Visit our workshop');
    await select('quote');
    expect(root.textContent).toContain('Alex Morgan');
    fixture.componentRef.setInput('locale', 'pl');
    await settle(fixture);
    expect(find<HTMLSelectElement>(root, 'select').value).toBe('quote');
    expect(root.textContent).toContain('Teraz rozumiem');
    expect(root.textContent).toContain('Highlight a quotation with attribution.');
    expect(find(root, '.preview').getAttribute('lang')).toBe('pl');
    find<HTMLButtonElement>(root, 'bx-admin-hint > .panel > bx-button button').click();
    await settle(fixture);
    expect(TestBed.inject(DOCUMENT).activeElement).toBe(find(root, '.toggle'));
    expect(root.querySelector('bx-blocks')).toBeNull();
    await open();
    expect(find<HTMLSelectElement>(root, 'select').value).toBe('quote');
    fixture.destroy();
    await render();
    expect(find<HTMLSelectElement>(root, 'select').value).toBe('text');
  });

  it('disables an empty catalogue independently of document content', async () => {
    jest.spyOn(TestBed.inject(BlockSamples), 'samples').mockReturnValue([]);
    await render();
    await open();
    expect(find<HTMLSelectElement>(root, 'select').disabled).toBe(true);
    expect(root.textContent).toContain('No block examples are available.');
    expect(root.querySelector('bx-blocks')).toBeNull();
  });

  it('uses the admin language independently of the edited content language and follows language changes', async () => {
    await render();
    await open();
    fixture.componentRef.setInput('locale', 'pl');
    await settle(fixture);
    expect(find(root, 'bx-link a').getAttribute('href')).toBe('/en/styleguide/content-formatting');
    await useLanguage('de');
    await settle(fixture);
    const link = find(root, 'bx-link a');
    expect(link.getAttribute('href')).toBe('/de/styleguide/content-formatting');
    expect(link.textContent).toContain('Referenz für Textformatierungen');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it.each(SUPPORTED_LOCALES)('translates the reference help link in %s', async locale => {
    await useLanguage(locale);
    await render();
    await open();

    expect(find(root, 'bx-link a').getAttribute('href')).toBe(
      `/${locale}/styleguide/content-formatting`,
    );
    expect(find(root, 'bx-link a').textContent).toContain(
      {
        en: 'Content formatting reference',
        de: 'Referenz für Textformatierungen',
        pl: 'Przykłady formatowania treści',
        fr: 'Référence de mise en forme du contenu',
        es: 'Referencia de formato del contenido',
        nl: 'Naslagwerk voor inhoudsopmaak',
        it: 'Guida alla formattazione dei contenuti',
      }[locale],
    );
  });

  it('keeps the selector and description during loading, then retries a failed renderer', async () => {
    const registry = TestBed.inject(BlockRegistry);
    let finish: (value: null) => void = () => undefined;
    const pending = new Promise<null>(resolve => {
      finish = resolve;
    });
    const resolve = jest
      .spyOn(registry, 'resolve')
      .mockImplementation(type =>
        type === 'quote' ? pending : Promise.resolve(registry.component(type)),
      );
    await render();
    await open();
    const field = find<HTMLSelectElement>(root, 'select');
    field.value = 'quote';
    field.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await Promise.resolve();
    fixture.detectChanges();
    expect(find(root, '[role="region"]').getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector('bx-skeleton')).not.toBeNull();
    expect(root.textContent).toContain('Highlight a quotation with attribution.');
    finish(null);
    await settle(fixture);
    expect(root.textContent).toContain('This example could not be loaded.');
    resolve.mockRestore();
    find<HTMLButtonElement>(root, 'bx-block-sample-preview bx-button button').click();
    await settle(fixture);
    expect(root.querySelector('bx-quote-block')).not.toBeNull();
    expect(root.querySelector('bx-alert')).toBeNull();
  });

  it('handles image failure in place and remounts on Retry, without retaining the error for another selection', async () => {
    await render();
    await open();
    await select('image');
    const image = find<HTMLImageElement>(root, 'bx-image-block img');
    image.dispatchEvent(new Event('error'));
    await settle(fixture);
    expect(root.textContent).toContain('This example could not be loaded.');
    find<HTMLButtonElement>(root, 'bx-block-sample-preview bx-button button').click();
    await settle(fixture);
    expect(find(root, 'bx-image-block img')).not.toBe(image);
    await select('text');
    expect(root.querySelector('bx-alert')).toBeNull();
  });

  it('shows a local embed placeholder with its fallback and removes it on collapse', async () => {
    await render();
    await open();
    await select('embed');
    expect(root.querySelector('iframe')).toBeNull();
    expect(root.querySelector('bx-embed-block .frame')).not.toBeNull();
    expect(find(root, 'bx-embed-block .fallback').getAttribute('href')).toBe(
      TEST_BLOCK_SAMPLE_ASSETS.film,
    );
    expect(root.textContent).toContain('This synthetic video is bundled with the starter.');
    await open();
    expect(root.querySelector('bx-embed-block')).toBeNull();
    expect(TestBed.inject(AdminHints).opened('content.block-examples')).toBe(false);
  });
});

it('renders every core example with the bundled starter defaults and no media service', async () => {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      { provide: AdminSession, useValue: { me: () => ({ id: 'empty-starter' }) } },
    ],
  });
  TestBed.inject(DOCUMENT).defaultView?.localStorage.clear();
  await useLanguage();
  const fixture = TestBed.createComponent(BlockExamples);
  fixture.componentRef.setInput('locale', 'en');
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  find<HTMLButtonElement>(root, '.toggle').click();
  await settle(fixture);
  for (const type of ['text', 'image', 'gallery', 'textImage', 'quote', 'cta', 'embed']) {
    const select = find<HTMLSelectElement>(root, 'select');
    select.value = type;
    select.dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(root.querySelector('bx-alert')).toBeNull();
    expect(root.querySelector('section[data-block="' + type + '"]')).not.toBeNull();
    expect(root.querySelector('iframe')).toBeNull();
    for (const image of root.querySelectorAll('img')) {
      expect(image.getAttribute('src')).toMatch(/^assets\/block-samples\/[a-z]+\.svg$/);
    }
  }
  expect(find(root, 'video').getAttribute('src')).toBe(BUNDLED_BLOCK_SAMPLE_ASSETS.film);
  expect(find(root, 'video').hasAttribute('controls')).toBe(true);
  expect(find(root, '.fallback').getAttribute('href')).toBe(BUNDLED_BLOCK_SAMPLE_ASSETS.film);
});

import { HttpErrorResponse } from '@angular/common/http';
import { Component, input, model, output, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  type BlockFieldSchema,
  type BlockTypeSchema,
  ContentPreviewApi,
  type EditorPageChoices,
  EditorPagesApi,
  MediaAdminApi,
  type PageBlock,
} from '@basic/api';
import { type MediaAsset, MediaPicker } from '@basic/contexts/media';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../../testing/dialog';
import { find } from '../../../../../testing/dom';
import markdownTables from '../../../../../testing/markdown-tables.json';
import { settle } from '../../../../../testing/settle';

import { BlockEditor } from './block-editor';
import { type BlockErrors } from './block-editor-data';

const mediaGet = jest.fn(() =>
  of({
    id: IMAGE,
    kind: 'image',
    status: 'ready',
    title: {},
    alt: {},
    filename: 'flyer.jpg',
  } as MediaAsset),
);
const IMAGE = '019abaaa-0000-7000-8000-000000000001';
const TYPES: readonly BlockTypeSchema[] = [
  {
    name: 'text',
    version: 1,
    project: false,
    fields: [{ name: 'body', kind: 'markdown', translated: true, required: true, max: 20000 }],
  },
  {
    name: 'x-demo',
    version: 1,
    project: true,
    fields: [
      { name: 'heading', kind: 'plain', translated: true, required: true, max: 80 },
      { name: 'more', kind: 'link', translated: false, required: false, max: 2048 },
      {
        name: 'source',
        kind: 'link',
        external: true,
        translated: false,
        required: false,
        max: 2048,
      },
      { name: 'film', kind: 'embed', translated: false, required: false, max: 200 },
      { name: 'flyer', kind: 'media', translated: false, required: false },
      { name: 'alt', kind: 'plain', translated: true, required: false, max: 200 },
      { name: 'target', kind: 'page', translated: false, required: false, max: 36 },
      {
        name: 'variant',
        kind: 'choice',
        translated: false,
        required: true,
        options: ['light', 'dark'],
      },
      {
        name: 'width',
        kind: 'choice',
        translated: false,
        required: false,
        options: ['normal', 'wide'],
      },
      {
        name: 'cards',
        kind: 'items',
        translated: true,
        required: false,
        max: 2,
        items: [{ name: 'title', kind: 'plain', translated: false, required: false, max: 40 }],
      },
    ],
  },
  {
    name: 'image',
    version: 2,
    project: false,
    fields: [
      { name: 'media', kind: 'media', translated: false, required: true },
      { name: 'darkMedia', kind: 'media', translated: false, required: false },
      { name: 'alt', kind: 'plain', translated: true, required: false, max: 200 },
    ],
  },
];

@Component({
  selector: 'bx-media-picker',
  template: `@if (open()) { <button type="button" class="choose-media" (click)="choose()">Pick</button> }`,
})
class Picker {
  public readonly userId = input('');
  public readonly open = model(false);
  public readonly permissions = input.required<readonly string[]>();
  public readonly selected = output<MediaAsset>();
  public readonly kind = input<MediaAsset['kind']>('image');
  public readonly multiple = input(false);
  public readonly max = input<number | undefined>();
  public readonly selectedMany = output<MediaAsset[]>();
  /** The alt text the library holds for the picked image; none, as after an upload. */
  public static alt: MediaAsset['alt'] = {};
  public static key: string | null = 'price-list';
  public choose(): void {
    this.selected.emit({
      id: IMAGE,
      kind: this.kind(),
      key: Picker.key,
      status: 'ready',
      filename: 'flyer.jpg',
      title: this.kind() === 'document' ? { de: 'Preisliste' } : {},
      releaseState: 'protected',
      alt: Picker.alt,
    } as MediaAsset);
    this.open.set(false);
  }
}

@Component({
  imports: [BlockEditor],
  template: `<bx-block-editor [(blocks)]="blocks" [types]="types" [locale]="locale()" [errors]="errors()"
    [headingLevel]="headingLevel()" [contentMode]="contentMode()" [pages]="pages" [permissions]="permissions()" [disabled]="disabled()" [newId]="newId" />`,
})
class Host {
  public types = TYPES;
  public readonly contentMode = signal(false);
  public readonly headingLevel = signal<2 | 3 | 4>(3);
  public readonly disabled = signal(false);
  public readonly blocks = signal<readonly PageBlock[]>([]);
  public readonly locale = signal<Locale>('de');
  public readonly errors = signal<BlockErrors>({});
  public readonly permissions = signal<readonly string[]>(['media.read']);
  public readonly pages = [{ value: 'page-1', label: 'About' }];
  private count = 0;
  public readonly newId = (): string => `id-${String(++this.count)}`;
}

const choice = (id: string): EditorPageChoices['items'][number] => ({
  id,
  labels: { en: 'Page ' + id },
  paths: { en: '/en/' + id },
});
const choicePage: EditorPageChoices = { items: [choice('first')], total: 26, page: 1, pages: 2 };
const choices = jest.fn((_search: string, _page: number) => of(choicePage));
const selectedChoices = jest.fn((ids: readonly string[]) =>
  of({
    items: ids.map(choice),
    total: ids.length,
    page: 1,
    pages: 1,
  }),
);

let fixture: ComponentFixture<Host>;
const renderBlocks = jest.fn();
beforeAll(() => polyfillDialog());
const previewButtons = (root: ParentNode): (string | null)[] =>
  Array.from(root.querySelectorAll('button'))
    .map(item => item.textContent?.trim() ?? null)
    .filter(label => label === 'Preview');
async function open(remote = false): Promise<{ root: HTMLElement; host: Host }> {
  renderBlocks.mockReset();
  choices.mockReset().mockReturnValue(of(choicePage));
  selectedChoices
    .mockReset()
    .mockImplementation(ids =>
      of({ items: ids.map(choice), total: ids.length, page: 1, pages: 1 }),
    );
  mediaGet.mockReset().mockImplementation(() =>
    of({
      id: IMAGE,
      kind: 'image',
      status: 'ready',
      title: {},
      alt: {},
      filename: 'flyer.jpg',
    } as MediaAsset),
  );
  TestBed.configureTestingModule({
    imports: [Host],
    providers: [
      { provide: ContentPreviewApi, useValue: { renderBlocks } },
      ...(remote ? [{ provide: EditorPagesApi, useValue: { choices, selectedChoices } }] : []),
      { provide: MediaAdminApi, useValue: { get: mediaGet } },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  TestBed.overrideComponent(BlockEditor, {
    remove: { imports: [MediaPicker] },
    add: { imports: [Picker] },
  });
  await TestBed.inject(AdminLanguage).follow('en');
  fixture = TestBed.createComponent(Host);
  fixture.componentInstance.contentMode.set(remote);
  await settle(fixture);
  return { root: fixture.nativeElement as HTMLElement, host: fixture.componentInstance };
}
function button(root: ParentNode, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find(
    item => (item.getAttribute('aria-label') ?? item.textContent ?? '').trim() === label,
  );
  if (found === undefined) throw new Error(`No button ${label}`);
  return found;
}
async function type(root: ParentNode, selector: string, value: string): Promise<void> {
  const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (field === null) throw new Error(`No ${selector}`);
  field.value = value;
  field.dispatchEvent(new Event('input'));
  await settle(fixture);
}
async function add(root: HTMLElement, name: string): Promise<void> {
  const select = root.querySelector<HTMLSelectElement>('.add select');
  if (select === null) throw new Error('No type select');
  select.value = name;
  select.dispatchEvent(new Event('change'));
  button(root, 'Add block').click();
  await settle(fixture);
}

it('chooses and removes a dark image independently and keeps the shared alt text', async () => {
  const { root, host } = await open();
  await add(root, 'image');
  const dark = root.querySelector<HTMLElement>('[aria-label="Image for dark scheme"]');
  if (dark === null) throw new Error('Missing dark image control');
  expect(dark.textContent).toContain('Optional image for the dark scheme');
  button(dark, 'Choose from the media library').click();
  await settle(fixture);
  root.querySelector<HTMLButtonElement>('.choose-media')?.click();
  await settle(fixture);
  expect(host.blocks()[0]?.shared['darkMedia']).toBe(IMAGE);
  expect(host.blocks()[0]?.shared['media']).toBe('');
  expect(host.blocks()[0]?.translations.de?.['alt']).toBeUndefined();
  await type(root, 'input[type="text"]', 'Shared description');
  button(dark, 'Remove').click();
  await settle(fixture);
  expect(host.blocks()[0]?.shared['darkMedia']).toBe('');
  expect(host.blocks()[0]?.translations.de?.['alt']).toBe('Shared description');
});

it('connects actual v4 Markdown and item fields to the shared content editor while preserving legacy controls', async () => {
  const { root, host } = await open();
  host.types = [
    ...TYPES,
    {
      name: 'x-markdown-items',
      version: 1,
      project: true,
      fields: [
        {
          name: 'cards',
          kind: 'items',
          translated: true,
          required: false,
          max: 2,
          items: [{ name: 'body', kind: 'markdown', translated: true, required: true, max: 1000 }],
        },
      ],
    },
  ];
  host.blocks.set([
    {
      type: 'text',
      version: 1,
      shared: {},
      translations: { de: { body: 'Text source' } },
      omittedIn: [],
    },
    {
      type: 'x-markdown-items',
      version: 1,
      shared: {},
      translations: { de: { cards: [{ body: 'Item source' }] } },
      omittedIn: [],
    },
  ]);
  await settle(fixture);
  expect(root.querySelector('bx-blog-body-editor')).toBeNull();
  expect(root.querySelectorAll('textarea')).toHaveLength(2);
  expect(Array.from(root.querySelectorAll('textarea'), field => field.rows)).toEqual([6, 6]);
  host.contentMode.set(true);
  host.permissions.set(['content.write', 'media.read']);
  await settle(fixture);
  const editors = root.querySelectorAll('bx-blog-body-editor');
  expect(editors).toHaveLength(2);
  expect(previewButtons(root)).toEqual([]);
  for (const editor of editors) {
    // Each Markdown field of a block also links a document (issue 2598).
    expect(editor.textContent).toContain('Link document');
    const field = editor.querySelector('textarea');
    if (field === null) throw new Error('Missing actual Markdown source control');
    expect(field.rows).toBe(6);
    expect(field.readOnly).toBe(false);
    expect(root.querySelector(`label[for="${field.id}"]`)?.textContent).toContain('Text');
  }
  await type(root, 'li.entry:first-child bx-blog-body-editor textarea', 'Changed content');
  await type(root, 'li.entry:nth-child(2) bx-blog-body-editor textarea', 'Changed item');
  expect(host.blocks()[0]?.translations.de?.['body']).toBe('Changed content');
  expect(host.blocks()[1]?.translations.de?.['cards']).toEqual([{ body: 'Changed item' }]);
  const before = host.blocks();
  host.permissions.set(['blog.write', 'media.read']);
  await settle(fixture);
  expect(root.querySelector<HTMLTextAreaElement>('textarea')?.readOnly).toBe(true);
  await type(root, 'li.entry:first-child bx-blog-body-editor textarea', 'Unauthorized edit');
  expect(host.blocks()).toBe(before);
  host.permissions.set(['content.write']);
  host.disabled.set(true);
  await settle(fixture);
  expect(root.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true);
  expect(root.querySelector('bx-blog-body-editor bx-media-picker')).toBeNull();
  expect(renderBlocks).not.toHaveBeenCalled();
  expect(host.blocks()).toBe(before);
});

it('generates one control per field kind from the catalog, project types included', async () => {
  const { root, host } = await open();
  await add(root, 'text');
  await add(root, 'x-demo');
  expect(host.blocks().map(block => block.type)).toEqual(['text', 'x-demo']);
  const [text, demo] = Array.from(root.querySelectorAll('li.entry'));
  expect(text?.querySelectorAll('textarea')).toHaveLength(1);
  expect(demo?.querySelectorAll('input[type="text"]')).toHaveLength(2);
  expect(demo?.querySelectorAll('input[type="url"]')).toHaveLength(3);
  expect(
    Array.from(demo?.querySelectorAll('select') ?? []).map(item => item.options.length),
  ).toEqual([2, 2, 2]);
  expect(demo?.textContent).toContain('Nothing chosen');
  expect(button(demo as HTMLElement, 'Add entry').disabled).toBe(false);
  expect(demo?.querySelectorAll('input[type="checkbox"]')).toHaveLength(7);
});

it('keeps one structure over all languages and writes text into the shown language only', async () => {
  const { root, host } = await open();
  await add(root, 'text');
  await add(root, 'x-demo');
  await type(root, 'li.entry:nth-child(2) input[type="text"]', 'Hallo');
  host.locale.set('en');
  await settle(fixture);
  expect(
    root.querySelector<HTMLInputElement>('li.entry:nth-child(2) input[type="text"]')?.value,
  ).toBe('');
  await type(root, 'li.entry:nth-child(2) input[type="text"]', 'Hello');
  button(root, 'Move x-demo block 2 up').click();
  await settle(fixture);
  expect(host.blocks().map(block => block.id)).toEqual(['id-2', 'id-1']);
  expect(host.blocks()[0]?.translations).toEqual({
    de: { heading: 'Hallo' },
    en: { heading: 'Hello' },
  });
  expect(button(root, 'Move x-demo block 1 up').disabled).toBe(true);
});

it('hides a block in single languages without removing it, and removes on request', async () => {
  const { root, host } = await open();
  await add(root, 'text');
  const fr = Array.from(root.querySelectorAll('bx-checkbox')).find(item =>
    item.textContent?.includes('Français'),
  );
  fr?.querySelector<HTMLInputElement>('input')?.click();
  await settle(fixture);
  expect(host.blocks()[0]?.omittedIn).toEqual(['fr']);
  expect(root.querySelectorAll('li.entry')).toHaveLength(1);
  button(root, 'Remove Text block 1').click();
  await settle(fixture);
  expect(host.blocks()).toEqual([]);
  expect(root.textContent).toContain('no blocks yet');
});

it('chooses an image and a page, and shows the refusal of the server at the field', async () => {
  const { root, host } = await open();
  await add(root, 'x-demo');
  button(root, 'Choose from the media library').click();
  await settle(fixture);
  root.querySelector<HTMLButtonElement>('.choose-media')?.click();
  await settle(fixture);
  expect(host.blocks()[0]?.shared['flyer']).toBe(IMAGE);
  // The words of the file name do not become the alt text of the block (issue 2598).
  expect(host.blocks()[0]?.translations.de?.['alt']).toBeUndefined();
  expect(root.textContent).toContain('flyer.jpg');
  // The alt text of the library is taken over while the field of the block is empty.
  Picker.alt = { de: 'Ein Flyer am Schwarzen Brett' };
  button(root, 'Change').click();
  await settle(fixture);
  root.querySelector<HTMLButtonElement>('.choose-media')?.click();
  await settle(fixture);
  Picker.alt = {};
  expect(host.blocks()[0]?.translations.de?.['alt']).toBe('Ein Flyer am Schwarzen Brett');

  host.blocks.update(blocks =>
    blocks.map(block => ({
      ...block,
      translations: { de: { ...block.translations.de, alt: 'My description' } },
    })),
  );
  await settle(fixture);
  button(root, 'Change').click();
  await settle(fixture);
  root.querySelector<HTMLButtonElement>('.choose-media')?.click();
  await settle(fixture);
  expect(host.blocks()[0]?.translations.de?.['alt']).toBe('My description');

  host.errors.set({ '0.shared.flyer': 'invalid_media', '0.translations.de.heading': 'too_long' });
  await settle(fixture);
  const messages = Array.from(root.querySelectorAll('.error')).map(
    item => item.textContent?.trim() ?? '',
  );
  expect(messages).toEqual([
    expect.stringContaining('too long'),
    expect.stringContaining('This image cannot be used'),
  ]);
});

it('offers the width with its own names and starts a new block normal', async () => {
  const { root, host } = await open();
  await add(root, 'x-demo');
  expect(host.blocks()[0]?.shared['width']).toBe('normal');
  const field = Array.from(root.querySelectorAll('bx-form-field')).find(item =>
    item.textContent?.includes('Wide is as broad as'),
  );
  const options = Array.from(field?.querySelectorAll('option') ?? [], item =>
    item.textContent?.trim(),
  );
  expect(options).toEqual(['Normal', 'Wide']); // not the "Wide (16:9)" of a video
  // a block from before the field shows the default
  host.blocks.update(blocks => blocks.map(block => ({ ...block, shared: {} })));
  await settle(fixture);
  expect(field?.querySelector('select')?.value).toBe('normal');
});

it('checks a link while typing with the rule of the server', async () => {
  const { root } = await open();
  await add(root, 'x-demo');
  await type(root, 'input[type="url"]:first-of-type', 'javascript:alert(1)');
  expect(root.querySelector('.error')?.textContent).toContain('https://');
  await type(root, 'input[type="url"]:first-of-type', '/de/kontakt');
  expect(root.querySelector('.error')).toBeNull();
});

it('uses the catalog external constraint and HTTPS-only guidance while typing', async () => {
  const { root } = await open();
  await add(root, 'x-demo');
  const source = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="url"]')).find(
    item => item.closest('bx-form-field')?.textContent?.includes('https:// only') === true,
  );
  if (source === undefined) throw new Error('No external link field');
  expect(source.closest('bx-form-field')?.textContent).toContain('https:// only');
  for (const value of ['/path', 'http://example.org', 'javascript:alert(1)']) {
    source.value = value;
    source.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(source.closest('bx-form-field')?.querySelector('.error')?.textContent).toBe(
      'Use an address that starts with https://.',
    );
  }
  for (const value of ['HTTPS://example.org', '']) {
    source.value = value;
    source.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(source.closest('bx-form-field')?.querySelector('.error')).toBeNull();
  }
});

it('checks an embed address against the allowlist while typing', async () => {
  const { root } = await open();
  await add(root, 'x-demo');
  const film = (): HTMLInputElement => {
    const field = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="url"]')).find(
      item => item.closest('bx-form-field')?.textContent?.includes('film') === true,
    );
    if (field === undefined) throw new Error('No film field');
    return field;
  };
  film().value = 'https://evil.example/embed/abcdefghijk';
  film().dispatchEvent(new Event('input'));
  await settle(fixture);
  expect(root.textContent).toContain('Use the player address of YouTube');
  film().value = 'https://player.vimeo.com/video/123456';
  film().dispatchEvent(new Event('input'));
  await settle(fixture);
  expect(root.textContent).not.toContain('Use the player address of YouTube');
});

it.each([
  ['required', 'Add at least one block'],
  ['too_long', 'too large'],
  ['too_many', 'at most 60 blocks'],
  ['page_only', 'Only pages can have blocks'],
])('names the refusal %s of the whole list by its own message', async (code, message) => {
  const { root, host } = await open();
  host.errors.set({ list: code as 'required' });
  await settle(fixture);
  expect(root.querySelector('p.error')?.textContent).toContain(message);
});

describe('preview', () => {
  it.each(markdownTables)(
    'previews a $name typed into text.body through the public block renderer',
    async table => {
      const { root, host } = await open();
      host.permissions.set(['blog.write']);
      await add(root, 'text');
      await type(root, 'textarea', table.markdown);
      renderBlocks.mockReturnValue(
        of({ blocks: [{ id: 'table', type: 'text', fields: { body: { html: table.html } } }] }),
      );
      button(root, 'Preview').click();
      await settle(fixture);
      const [, sent] = renderBlocks.mock.calls[0] as [string, readonly PageBlock[]];
      expect(sent[0]?.translations.de).toEqual({ body: table.markdown });
      const region = root.querySelector(
        '.preview bx-blocks bx-text-block bx-rich-text .body > .table-scroll',
      );
      expect(region?.querySelector('table')?.outerHTML).toBe(table.html.trim());
      expect(region?.getAttribute('tabindex')).toBe('0');
    },
  );

  it('has no preview without blog.write or without a block it can render', async () => {
    const { root, host } = await open();
    await add(root, 'text');
    expect(previewButtons(root)).toEqual([]);
    host.permissions.set(['blog.write']);
    await settle(fixture);
    expect(previewButtons(root)).toEqual(['Preview']);
    host.blocks.set([]);
    await settle(fixture);
    expect(previewButtons(root)).toEqual([]);
  });

  it('sends the unsaved blocks with the language shown and renders the answer at the chosen width', async () => {
    const { root, host } = await open();
    host.permissions.set(['blog.write']);
    await add(root, 'text');
    await type(root, 'textarea', 'Unsaved **text**');
    renderBlocks.mockReturnValue(
      of({
        blocks: [
          {
            id: 'a',
            type: 'text',
            fields: { body: { html: '<p>Unsaved <strong>text</strong></p>' } },
          },
        ],
      }),
    );

    button(root, 'Preview').click();
    await settle(fixture);

    const [locale, sent] = renderBlocks.mock.calls[0] as [string, readonly PageBlock[]];
    expect(locale).toBe('de');
    expect(sent[0]?.translations.de).toEqual({ body: 'Unsaved **text**' });
    expect(root.querySelector('bx-block-preview-frame')?.getAttribute('data-width')).toBe('1440');
    expect(root.querySelector('.preview')?.getAttribute('lang')).toBe('de');
    expect(root.querySelector('.preview bx-blocks strong')?.textContent).toBe('text');
    button(root, '390').click();
    await settle(fixture);
    expect(root.querySelector('bx-block-preview-frame')?.getAttribute('data-width')).toBe('390');
    button(root, 'Back to editing').click();
    await settle(fixture);
    expect(root.querySelector('.preview')).toBeNull();
  });

  it('keeps the blocks and offers a retry when the server refuses the preview', async () => {
    const { root, host } = await open();
    host.permissions.set(['blog.write']);
    await add(root, 'text');
    renderBlocks.mockReturnValueOnce(throwError(() => new Error('422')));

    button(root, 'Preview').click();
    await settle(fixture);

    expect(root.textContent).toContain('The preview could not be loaded. Try again.');
    expect(root.querySelector('.preview')).toBeNull();
    expect(host.blocks()).toHaveLength(1);
  });
});

it('labels blocks outside their shared period and keeps all blocks in the editor', async () => {
  const { root, host } = await open();
  await add(root, 'text');
  const current = host.blocks()[0];
  if (current === undefined) throw new Error('Missing block');
  host.blocks.set([
    { ...current, visibleFrom: '2099-11-18T09:00:00Z' },
    { ...current, id: 'expired', visibleUntil: '2000-01-01T09:00:00Z' },
    { ...current, id: 'visible' },
  ]);
  await settle(fixture);
  expect(
    [...root.querySelectorAll('.head bx-badge')].map(badge => badge.textContent?.trim()),
  ).toEqual(['Scheduled', 'Expired']);
  expect(root.querySelectorAll('bx-visibility-period')).toHaveLength(3);
  const until = root.querySelectorAll<HTMLInputElement>('bx-visibility-period .until input')[0];
  if (until === undefined) throw new Error('Missing block period');
  until.value = '2099-11-19T09:00';
  until.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
  expect(host.blocks()[0]?.visibleUntil).toBe(
    new Date(2099, 10, 19, 9).toISOString().replace('.000Z', 'Z'),
  );
  host.errors.set({ '0.visibleUntil': 'not_after_from' });
  await settle(fixture);
  expect(until.getAttribute('aria-invalid')).toBe('true');
});

it('guards disabled block mutations, reordering, periods and delayed media selection', async () => {
  const { root, host } = await open();
  await add(root, 'x-demo');
  await add(root, 'text');
  interface Place {
    index: number;
    field: BlockFieldSchema;
    at: number | null;
    leaf: BlockFieldSchema;
  }
  const editor = fixture.debugElement.query(By.directive(BlockEditor)).componentInstance as {
    add: () => void;
    remove: (index: number) => void;
    move: (index: number, delta: -1 | 1) => void;
    omit: (index: number, locale: Locale, omitted: boolean) => void;
    set: (place: Place, value: string) => void;
    addRecord: (index: number, field: BlockFieldSchema) => void;
    removeRecord: (index: number, field: BlockFieldSchema, at: number) => void;
    period: (index: number, side: 'visibleFrom', value: string) => void;
    choose: (place: Place) => void;
    picked: (asset: MediaAsset) => void;
  };
  const media = TYPES[1]?.fields.find(field => field.kind === 'media');
  const cards = TYPES[1]?.fields.find(field => field.kind === 'items');
  if (!media || !cards) throw new Error('Missing block fields');
  const place = { index: 0, field: media, leaf: media, at: null };
  editor.choose(place);
  host.disabled.set(true);
  await settle(fixture);
  const stored = host.blocks();
  editor.add();
  editor.remove(0);
  editor.move(0, 1);
  editor.omit(0, 'de', true);
  editor.set(place, 'changed');
  editor.addRecord(0, cards);
  editor.removeRecord(0, cards, 0);
  editor.period(0, 'visibleFrom', '2031-01-01T00:00:00Z');
  editor.picked({ id: IMAGE, kind: 'image', status: 'ready' } as MediaAsset);
  expect(host.blocks()).toEqual(stored);
  expect(renderBlocks).not.toHaveBeenCalled();
});

it('names a trashed image and explains the save refusal beside Change and Remove', async () => {
  const { root, host } = await open();
  mediaGet.mockReturnValue(
    of({
      id: IMAGE,
      kind: 'image',
      status: 'ready',
      trashed: true,
      title: { de: 'Trashed illustration' },
      alt: {},
    } as MediaAsset),
  );
  await add(root, 'x-demo');
  host.blocks.update(blocks =>
    blocks.map(block => ({ ...block, shared: { ...block.shared, flyer: IMAGE } })),
  );
  await settle(fixture);
  expect(root.textContent).toContain('Trashed illustration');
  expect(root.textContent).toContain('This file is in the trash.');
  expect(root.textContent).toContain('The content cannot be saved');
  button(root, 'Remove').click();
  await settle(fixture);
  expect(host.blocks()[0]?.shared['flyer']).toBe('');
  expect(root.textContent).not.toContain('This file is in the trash.');
});

it('keeps legacy page fields static and never requests pages without a v4 page leaf', async () => {
  const { root, host } = await open();
  await add(root, 'x-demo');
  expect(root.querySelectorAll('.page-choice')).toHaveLength(0);
  expect(choices).not.toHaveBeenCalled();
  expect(selectedChoices).not.toHaveBeenCalled();
  host.blocks.set([]);
  host.contentMode.set(true);
  await settle(fixture);
  await add(root, 'text');
  expect(choices).not.toHaveBeenCalled();
  expect(selectedChoices).not.toHaveBeenCalled();
});

it('searches and pages a bounded catalogue while retaining an off-page selected label and local field value', async () => {
  const { root, host } = await open(true);
  choices.mockImplementation((search, page) =>
    of({
      items: [choice(search ? 'searched' : page === 2 ? 'beyond-25' : 'first')],
      total: search ? 1 : 26,
      page,
      pages: search ? 1 : 2,
    }),
  );
  host.blocks.set([
    {
      id: 'remote',
      type: 'x-demo',
      version: 1,
      shared: { target: 'stored-off-page' },
      translations: {},
      omittedIn: [],
    },
  ]);
  await settle(fixture);
  expect(choices).toHaveBeenCalledTimes(1);
  expect(choices).toHaveBeenLastCalledWith('', 1);
  expect(selectedChoices).toHaveBeenCalledWith(['stored-off-page']);
  const field = root.querySelector<HTMLSelectElement>('.page-choice select');
  if (!field) throw new Error('Missing remote page field');
  expect(field.value).toBe('stored-off-page');
  expect(field.selectedOptions[0]?.textContent?.trim()).toBe(
    'Page stored-off-page · /en/stored-off-page',
  );
  const pageField = root.querySelector('.page-choice');
  if (!pageField) throw new Error('Missing page field controls');
  button(pageField, 'Page 2').click();
  await settle(fixture);
  expect(choices).toHaveBeenLastCalledWith('', 2);
  expect(field.value).toBe('stored-off-page');
  expect(field.selectedOptions[0]?.textContent).toContain('Page stored-off-page');
  field.value = 'beyond-25';
  field.dispatchEvent(new Event('change'));
  await settle(fixture);
  expect(host.blocks()[0]?.shared['target']).toBe('beyond-25');
  const pending = new Subject<EditorPageChoices>();
  choices.mockReturnValueOnce(pending);
  await type(root, '.page-choice input[type=search]', 'searched');
  root
    .querySelector('.page-choice form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  fixture.detectChanges();
  await new Promise(resolve => setTimeout(resolve));
  fixture.detectChanges();
  expect(choices).toHaveBeenLastCalledWith('searched', 1);
  expect(field.selectedOptions[0]?.textContent).toContain('Page beyond-25');
  pending.next({ items: [choice('searched')], total: 1, page: 1, pages: 1 });
  pending.complete();
  await settle(fixture);
  expect(field.value).toBe('beyond-25');
  expect([...field.options].map(option => option.value)).toEqual(['', 'beyond-25', 'searched']);
  expect(host.blocks()[0]?.shared['target']).toBe('beyond-25');
  expect(selectedChoices).toHaveBeenCalledTimes(2);
});

it('resolves only selected page IDs in chunks of at most twenty', async () => {
  const { host } = await open(true);
  const ids = Array.from({ length: 21 }, (_, index) => 'selected-' + index);
  host.blocks.set(
    ids.map((id, index) => ({
      id: 'block-' + index,
      type: 'x-demo',
      version: 1,
      shared: { target: id },
      translations: {},
      omittedIn: [],
    })),
  );
  await settle(fixture);
  expect(choices).toHaveBeenCalledTimes(1);
  expect(selectedChoices.mock.calls.map(([selected]) => selected.length)).toEqual([20, 1]);
  expect(selectedChoices.mock.calls.flatMap(([selected]) => [...selected]).sort()).toEqual(
    [...ids].sort(),
  );
});

it('opens the picker with documents for a document field and with images for the next one', async () => {
  const { root, host } = await open();
  host.types = [
    ...TYPES,
    {
      name: 'x-file',
      version: 1,
      project: true,
      fields: [
        { name: 'file', kind: 'document', translated: false, required: false, max: 64 },
        { name: 'cover', kind: 'media', translated: false, required: false },
      ],
    },
  ];
  host.blocks.set([
    { id: 'one', type: 'x-file', version: 1, shared: {}, translations: {}, omittedIn: [] },
  ]);
  await settle(fixture);
  for (const field of root.querySelectorAll('[role=group].media')) {
    button(field, 'Choose from the media library').click();
    await settle(fixture);
    find<HTMLButtonElement>(root, '.choose-media').click();
    await settle(fixture);
  }
  expect(host.blocks()[0]?.shared).toMatchObject({ file: 'price-list', cover: IMAGE });
});

it('says under a document field why a document without a key cannot be used, until another is chosen', async () => {
  const { root, host } = await open();
  host.types = [
    ...TYPES,
    {
      name: 'x-file',
      version: 1,
      project: true,
      fields: [{ name: 'file', kind: 'document', translated: false, required: false, max: 64 }],
    },
  ];
  const block = { type: 'x-file', version: 1, shared: {}, translations: {}, omittedIn: [] };
  host.blocks.set([
    { ...block, id: 'one' },
    { ...block, id: 'two' },
  ]);
  await settle(fixture);
  const fields = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[role=group].media')];
  const choose = async (key: string | null): Promise<void> => {
    button(fields()[0] ?? root, 'Choose from the media library').click();
    await settle(fixture);
    Picker.key = key;
    find<HTMLButtonElement>(root, '.choose-media').click();
    await settle(fixture);
  };
  const seen: (Element | undefined)[] = [];
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement): void {
    seen.push(this);
  };
  await choose(null);
  // The bar with the save button stands over the lower edge of the page.
  expect(seen).toEqual([fields()[0]?.querySelector('[role=alert]')]);
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  expect(fields().map(field => field.querySelector('[role=alert]')?.textContent?.trim())).toEqual([
    'This document has no key, and this field needs one. Choose another document or ask your technical support to give it a key.',
    undefined,
  ]);
  expect(host.blocks()[0]?.shared).toEqual({});
  await choose('price-list');
  expect(root.querySelector('.media [role=alert]')).toBeNull();
  expect(host.blocks()[0]?.shared).toEqual({ file: 'price-list' });

  host.errors.set({ '0.shared.file': 'invalid_media' });
  await settle(fixture);
  expect(fields()[0]?.querySelector('[role=alert]')?.textContent?.trim()).toBe(
    'This document cannot be used. Choose a document that is ready and released.',
  );
});

it('explains the choice just made before an older refusal of the field, until the next save', async () => {
  const { root, host } = await open();
  host.types = [
    ...TYPES,
    {
      name: 'x-file',
      version: 1,
      project: true,
      fields: [{ name: 'file', kind: 'document', translated: false, required: true, max: 64 }],
    },
  ];
  host.blocks.set([
    { id: 'one', type: 'x-file', version: 1, shared: {}, translations: {}, omittedIn: [] },
  ]);
  host.errors.set({ '0.shared.file': 'required' });
  await settle(fixture);
  const message = (): string | undefined =>
    root.querySelector('.media [role=alert]')?.textContent?.trim();
  expect(message()).toBe('This value is required.');
  button(root, 'Choose from the media library').click();
  await settle(fixture);
  Picker.key = null;
  find<HTMLButtonElement>(root, '.choose-media').click();
  await settle(fixture);
  expect(message()).toContain('This document has no key');
  // The editor is locked while it is saved, and the same refusal comes back.
  host.disabled.set(true);
  await settle(fixture);
  host.disabled.set(false);
  await settle(fixture);
  expect(message()).toBe('This value is required.');
});

it('uses the document heading level when the same body is standalone or inside a page section', async () => {
  const { root, host } = await open();
  await add(root, 'text');
  expect(root.querySelector('li.entry h3')).not.toBeNull();
  host.headingLevel.set(2);
  await settle(fixture);
  expect(root.querySelector('li.entry h2')).not.toBeNull();
  expect(root.querySelector('li.entry h3')).toBeNull();
  host.headingLevel.set(4);
  await settle(fixture);
  expect(root.querySelector('li.entry h4')).not.toBeNull();
});

it('picks an id without a key only for a local link and names the protected document', async () => {
  const { root, host } = await open(true);
  host.blocks.set([
    {
      id: 'one',
      type: 'x-demo',
      version: 1,
      shared: { source: 'https://example.org' },
      translations: {},
      omittedIn: [],
    },
  ]);
  await settle(fixture);
  expect(root.querySelectorAll('.document-link button')).toHaveLength(1);
  button(root, 'Choose a document').click();
  await settle(fixture);
  Picker.key = null;
  try {
    find<HTMLButtonElement>(root, '.choose-media').click();
    await settle(fixture);
  } finally {
    Picker.key = 'price-list';
  }
  expect(host.blocks()[0]?.shared).toMatchObject({
    more: `media:${IMAGE}`,
    source: 'https://example.org',
  });
  expect(root.querySelector('.document-link bx-alert')?.textContent).toContain('Preisliste');
  expect(root.textContent).toContain('You can save the link to “Preisliste”.');
  expect(find<HTMLInputElement>(root, '.document-link input').value).toBe(
    'Preisliste (not public)',
  );
  host.errors.set({ '0.shared.more': 'document_not_public' });
  await settle(fixture);
  expect(root.textContent).toContain('You cannot add “Preisliste”.');
  host.errors.set({});
  host.permissions.set([]);
  await settle(fixture);
  expect(root.querySelector('.document-link button')).toBeNull();
  expect(root.textContent).not.toContain('Preisliste');
  expect(root.textContent).toContain('You do not have access to media.');
});

it('checks repeated links in items once and leaves ordinary addresses alone', async () => {
  const { root, host } = await open();
  host.types = [
    {
      name: 'x-links',
      version: 1,
      project: true,
      fields: [
        {
          name: 'cards',
          kind: 'items',
          translated: false,
          required: false,
          max: 3,
          items: [{ name: 'more', kind: 'link', translated: false, required: false, max: 2048 }],
        },
      ],
    },
  ];
  mediaGet.mockReturnValue(throwError(() => new Error('offline')));
  host.blocks.set([
    {
      id: 'one',
      type: 'x-links',
      version: 1,
      shared: {
        cards: [{ more: `media:${IMAGE}` }, { more: `media:${IMAGE}` }, { more: '/contact' }],
      },
      translations: {},
      omittedIn: [],
    },
  ]);
  await settle(fixture);
  expect(mediaGet).toHaveBeenCalledTimes(1);
  expect(mediaGet).toHaveBeenCalledWith(IMAGE);
  expect(root.querySelectorAll('.document-link bx-alert')).toHaveLength(2);
  expect(root.textContent).toContain('Documents could not be loaded.');
});

it('keeps pasted references editable during a lookup and clears a refusal on replacement', async () => {
  const { root, host } = await open();
  const response = new Subject<MediaAsset>();
  mediaGet.mockReturnValue(response);
  host.blocks.set([
    {
      id: 'one',
      type: 'x-demo',
      version: 1,
      shared: { more: `media:${IMAGE}` },
      translations: {},
      omittedIn: [],
    },
  ]);
  fixture.detectChanges();
  expect(root.querySelector('.document-link [role="status"]')?.textContent).toContain(
    'Loading document',
  );
  response.error(new HttpErrorResponse({ status: 403 }));
  await settle(fixture);
  expect(root.textContent).toContain('You do not have access to media.');
  await type(root, '.document-link input', '/contact');
  expect(root.querySelector('.document-link bx-alert')).toBeNull();
  expect(host.blocks()[0]?.shared).toMatchObject({ more: '/contact' });
  expect(mediaGet).toHaveBeenCalledTimes(1);
});

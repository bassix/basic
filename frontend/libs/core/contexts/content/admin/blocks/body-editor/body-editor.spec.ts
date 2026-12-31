import { Component, input, model, output, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { ContentPreviewApi, MediaAdminApi } from '@basic/api';
import { FormFieldWrapper, ToastService } from '@basic/components';
import { type MediaAsset, MediaPicker } from '@basic/contexts/media';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../../testing/dialog';
import { find } from '../../../../../testing/dom';
import markdownTables from '../../../../../testing/markdown-tables.json';
import { settle } from '../../../../../testing/settle';

import { BlogBodyEditor } from './body-editor';

const asset: MediaAsset = {
  id: '019abaaa-0000-7000-8000-000000000001',
  kind: 'image',
  status: 'ready',
  releaseState: 'protected',
  releaseRevision: 0,
  publicUrl: null,
  originalUrl: '/api/admin/media/fixture/original',
  key: null,
  width: 1200,
  height: 800,
  variants: [],
  title: { en: 'Studio photograph' },
  alt: { en: 'A studio', fr: 'Un atelier' },
  version: 1,
};
const api = { render: jest.fn(() => of({ bodyHtml: '<p>Rendered by the server.</p>' })) };
const media = { get: jest.fn((id: string) => of({ ...asset, id })) };
const toast = { show: jest.fn(() => 1), dismiss: jest.fn() };

@Component({
  selector: 'bx-media-picker',
  template: `@if (open()) { <button type="button" class="choose-media" [attr.data-kind]="kind()" (click)="choose()">Select an image</button> }`,
})
class Picker {
  public single: MediaAsset = asset;
  public readonly userId = input('');
  public readonly open = model(false);
  public readonly permissions = input.required<readonly string[]>();
  public readonly selected = output<MediaAsset>();
  public readonly multiple = input(false);
  public readonly kind = input<'image' | 'document'>('image');
  public readonly max = input<number | undefined>();
  public readonly selectedMany = output<MediaAsset[]>();

  public choose(): void {
    if (this.multiple())
      this.selectedMany.emit([
        { ...asset, id: '019abaaa-0000-7000-8000-000000000002', title: { en: 'Second image' } },
        asset,
      ]);
    else this.selected.emit(this.single);
    this.open.set(false);
  }
}

@Component({
  imports: [BlogBodyEditor, FormFieldWrapper],
  template: `<bx-form-field label="Body"><bx-blog-body-editor [(value)]="source"
    [locale]="locale()" [permissions]="permissions()" [writePermission]="writePermission()"
    [showPreview]="showPreview()" [readonly]="readonly()" [disabled]="disabled()"
    [documentLinks]="documentLinks()" /></bx-form-field>`,
})
class Host {
  public readonly source = signal('BeforeAfter');
  public readonly locale = signal<Locale>('en');
  public readonly permissions = signal(['blog.write', 'media.read']);
  public readonly writePermission = signal<'blog.write' | 'content.write'>('blog.write');
  public readonly showPreview = signal(true);
  public readonly documentLinks = signal(false);
  public readonly readonly = signal(false);
  public readonly disabled = signal(false);
}

let active: ComponentFixture<Host> | undefined;
async function open(): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement; host: Host }> {
  TestBed.configureTestingModule({
    imports: [Host],
    providers: [
      provideRouter([]),
      { provide: ContentPreviewApi, useValue: api },
      { provide: MediaAdminApi, useValue: media },
      { provide: ToastService, useValue: toast },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  TestBed.overrideComponent(BlogBodyEditor, {
    remove: { imports: [MediaPicker] },
    add: { imports: [Picker] },
  });
  await TestBed.inject(AdminLanguage).follow('en');
  const fixture = TestBed.createComponent(Host);
  active = fixture;
  document.body.append(fixture.nativeElement as HTMLElement);
  await settle(fixture);
  return { fixture, root: fixture.nativeElement as HTMLElement, host: fixture.componentInstance };
}

function button(root: ParentNode, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    item => item.textContent?.trim() === label,
  );
  if (found === undefined) throw new Error(`Missing action: ${label}`);
  return found;
}

async function choose(root: HTMLElement, fixture: ComponentFixture<Host>): Promise<void> {
  const field = find<HTMLTextAreaElement>(root, 'textarea');
  field.setSelectionRange(6, 11);
  field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  button(root, 'Insert image').click();
  await settle(fixture);
  find<HTMLButtonElement>(root, '.choose-media').click();
  await settle(fixture);
}

beforeAll(() => polyfillDialog());
beforeEach(() => {
  jest.clearAllMocks();
  toast.show.mockReset().mockReturnValueOnce(1).mockReturnValue(2);
  api.render.mockReset().mockReturnValue(of({ bodyHtml: '<p>Rendered by the server.</p>' }));
  media.get.mockReset().mockImplementation((id: string) => of({ ...asset, id }));
});
afterEach(() => {
  (active?.nativeElement as HTMLElement | undefined)?.remove();
  active?.destroy();
  active = undefined;
});

describe('blog body editing', () => {
  it('edits content and inserts a paired image without a Blog preview request or blog.write', async () => {
    const { fixture, root, host } = await open();
    expect(find<HTMLTextAreaElement>(root, 'textarea').rows).toBe(16);
    host.writePermission.set('content.write');
    host.showPreview.set(false);
    host.permissions.set(['content.write', 'media.read']);
    await settle(fixture);
    const field = find<HTMLTextAreaElement>(root, 'textarea');
    expect(field.readOnly).toBe(false);
    expect(root.querySelector(`label[for="${field.id}"]`)?.textContent).toContain('Body');
    field.value = 'Content-only source';
    field.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(host.source()).toBe('Content-only source');
    await choose(root, fixture);
    const dark = root.querySelector('.dark-variant');
    if (dark === null) throw new Error('Missing dark variant control');
    button(dark, 'Choose from the media library').click();
    await settle(fixture);
    const picker = fixture.debugElement.query(By.directive(Picker)).componentInstance as Picker;
    const darkId = '019abaaa-0000-7000-8000-000000000002';
    picker.single = { ...asset, id: darkId };
    find<HTMLButtonElement>(root, '.choose-media').click();
    await settle(fixture);
    button(root, 'Insert').click();
    await settle(fixture);
    expect(host.source()).toContain(`"id":"${asset.id}"`);
    expect(host.source()).toContain(`"darkId":"${darkId}"`);
    expect(root.querySelector('.tools')?.textContent).not.toContain('Preview');
    expect(api.render).not.toHaveBeenCalled();
  });

  it('keeps content source immutable when readonly, disabled or its write right is lost during selection', async () => {
    const { fixture, root, host } = await open();
    host.writePermission.set('content.write');
    host.permissions.set(['content.write', 'media.read']);
    await settle(fixture);
    // Even the default preview setting must never route content-only authoring to the Blog API.
    expect(root.querySelector('.tools')?.textContent).not.toContain('Preview');
    await choose(root, fixture);
    const before = host.source();
    host.readonly.set(true);
    await settle(fixture);
    expect(find<HTMLTextAreaElement>(root, 'textarea').readOnly).toBe(true);
    button(root, 'Insert').click();
    const field = find<HTMLTextAreaElement>(root, 'textarea');
    field.value = 'Forged readonly edit';
    field.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(host.source()).toBe(before);
    host.readonly.set(false);
    host.disabled.set(true);
    await settle(fixture);
    expect(field.disabled).toBe(true);
    button(root, 'Insert').click();
    expect(host.source()).toBe(before);
    host.disabled.set(false);
    host.permissions.set(['media.read', 'blog.write']);
    await settle(fixture);
    expect(field.readOnly).toBe(true);
    button(root, 'Insert').click();
    await settle(fixture);
    expect(host.source()).toBe(before);
    expect(root.querySelector('bx-media-picker')).toBeNull();
    host.permissions.set(['content.write']);
    await settle(fixture);
    expect(field.readOnly).toBe(false);
    expect(button(root, 'Insert').disabled).toBe(true);
    button(root, 'Insert').click();
    expect(host.source()).toBe(before);
    expect(root.querySelector('bx-media-picker')).toBeNull();
    expect(api.render).not.toHaveBeenCalled();
  });

  it('allows content typing without media.read but exposes no picker or media actions', async () => {
    const { fixture, root, host } = await open();
    host.writePermission.set('content.write');
    host.permissions.set(['content.write']);
    await settle(fixture);
    expect(root.querySelector('bx-media-picker')).toBeNull();
    expect(root.querySelector('.tools button')).toBeNull();
    expect(find<HTMLTextAreaElement>(root, 'textarea').readOnly).toBe(false);
    expect(media.get).not.toHaveBeenCalled();
    expect(api.render).not.toHaveBeenCalled();
  });

  it('chooses and removes a dark variant through the existing picker without changing the light alt', async () => {
    const { fixture, root, host } = await open();
    await choose(root, fixture);
    const dark = root.querySelector('.dark-variant');
    if (dark === null) throw new Error('Missing dark variant control');
    button(dark, 'Choose from the media library').click();
    await settle(fixture);
    const picker = fixture.debugElement.query(By.directive(Picker)).componentInstance as Picker;
    const darkId = '019abaaa-0000-7000-8000-000000000002';
    picker.single = {
      ...asset,
      id: darkId,
      title: { en: 'Dark artwork' },
      alt: { en: 'Do not replace the light alternative' },
    };
    find<HTMLButtonElement>(root, '.choose-media').click();
    await settle(fixture);
    expect(dark.textContent).toContain('Dark artwork');
    expect(find<HTMLInputElement>(root, '.options input').value).toBe('A studio');
    button(dark, 'Remove').click();
    await settle(fixture);
    expect(dark.textContent).not.toContain('Dark artwork');
    button(dark, 'Choose from the media library').click();
    await settle(fixture);
    find<HTMLButtonElement>(root, '.choose-media').click();
    await settle(fixture);
    button(root, 'Insert').click();
    await settle(fixture);
    const json = /```bx-image\n([^\n]+)\n```/.exec(host.source())?.[1];
    expect(JSON.parse(json ?? '')).toEqual({
      id: asset.id,
      align: 'full',
      darkId,
    });
  });

  it('keeps gallery identity, alt and dark references through picking, moving and saving', async () => {
    const { fixture, root, host } = await open();
    const second = '019abaaa-0000-7000-8000-000000000002';
    host.source.set(
      '```bx-gallery\n' +
        JSON.stringify({
          items: [{ id: asset.id, darkId: second, alt: 'Keep alt' }, { id: second }],
        }) +
        '\n```',
    );
    await settle(fixture);
    button(root, 'Edit gallery 1 (2 images)').click();
    await settle(fixture);
    expect(media.get).toHaveBeenCalledTimes(2);
    const first = root.querySelector('.gallery-item');
    if (first === null) throw new Error('Missing gallery item');
    button(first, 'Change').click();
    await settle(fixture);
    find<HTMLButtonElement>(root, '.choose-media').click();
    await settle(fixture);
    button(first, 'Move later').click();
    await settle(fixture);
    button(root, 'Save gallery').click();
    await settle(fixture);
    const json = /```bx-gallery\n([^\n]+)\n```/.exec(host.source())?.[1];
    expect(JSON.parse(json ?? '')).toEqual({
      items: [
        { id: second, align: 'full' },
        { id: asset.id, align: 'full', darkId: asset.id, alt: 'Keep alt' },
      ],
    });
  });

  it.each(markdownTables)(
    'previews the API HTML of a $name from the post Markdown source',
    async table => {
      const { fixture, root, host } = await open();
      const source = find<HTMLTextAreaElement>(root, 'textarea');
      source.value = table.markdown;
      source.dispatchEvent(new Event('input'));
      await settle(fixture);
      api.render.mockReturnValueOnce(of({ bodyHtml: table.html }));
      button(root, 'Preview').click();
      await settle(fixture);
      expect(api.render).toHaveBeenCalledWith('en', table.markdown);
      expect(host.source()).toBe(table.markdown);
      const region = root.querySelector('.preview bx-rich-text .body > .table-scroll');
      expect(region?.querySelector('table')?.outerHTML).toBe(table.html.trim());
      expect(region?.getAttribute('tabindex')).toBe('0');
    },
  );

  it('links a document by its id only where the editor is asked to, with the selected words as the link text', async () => {
    const { fixture, root, host } = await open();
    // Without the input there is no button: a place whose texts are not scanned does not ask for it.
    expect(root.textContent).not.toContain('Link document');
    expect(root.querySelectorAll('bx-media-picker')).toHaveLength(1);
    host.documentLinks.set(true);
    await settle(fixture);
    const pickers = fixture.debugElement
      .queryAll(By.directive(Picker))
      .map(found => found.componentInstance as Picker);
    const picker = pickers.find(found => found.kind() === 'document');
    if (!picker) throw new Error('Missing document picker');
    picker.single = {
      ...asset,
      kind: 'document',
      title: { en: 'Price *list*' },
      alt: {},
      mime: 'application/pdf',
    };
    const field = find<HTMLTextAreaElement>(root, 'textarea');
    field.setSelectionRange(6, 11);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    button(root, 'Link document').click();
    await settle(fixture);
    find<HTMLButtonElement>(root, '.choose-media[data-kind="document"]').click();
    await settle(fixture);
    expect(host.source()).toBe(`Before[After](media:${asset.id})`);
    expect(toast.show).toHaveBeenLastCalledWith('Document linked.', {
      kind: 'success',
      snackbar: true,
    });
    // Nothing selected: the title of the document names the link, as plain text.
    field.setSelectionRange(0, 0);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    button(root, 'Link document').click();
    await settle(fixture);
    find<HTMLButtonElement>(root, '.choose-media[data-kind="document"]').click();
    await settle(fixture);
    expect(host.source()).toBe(
      `[Price \\*list\\*](media:${asset.id})Before[After](media:${asset.id})`,
    );
    // A whole link selected becomes a link by id with its words, not with its address shown.
    host.source.set('[Old list](https://example.com/list.pdf)');
    await settle(fixture);
    field.setSelectionRange(0, host.source().length);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    button(root, 'Link document').click();
    await settle(fixture);
    find<HTMLButtonElement>(root, '.choose-media[data-kind="document"]').click();
    await settle(fixture);
    expect(host.source()).toBe(`[Old list](media:${asset.id})`);
    host.source.set(`[Price \\*list\\*](media:${asset.id})Before[After](media:${asset.id})`);
    await settle(fixture);
    // An image picked there is no document: nothing is inserted.
    picker.single = asset;
    button(root, 'Link document').click();
    await settle(fixture);
    find<HTMLButtonElement>(root, '.choose-media[data-kind="document"]').click();
    await settle(fixture);
    expect(host.source()).toBe(
      `[Price \\*list\\*](media:${asset.id})Before[After](media:${asset.id})`,
    );
  });

  it('prefills localized alt and inserts at the captured caret without deleting selected text', async () => {
    const { fixture, root, host } = await open();
    await choose(root, fixture);
    expect(find<HTMLInputElement>(root, '.options input').value).toBe('A studio');
    button(root, 'Insert').click();
    await settle(fixture);
    expect(host.source()).toBe(
      `Before\n\n\`\`\`bx-image\n{"id":"${asset.id}","align":"full"}\n\`\`\`\n\nAfter`,
    );
    const field = find<HTMLTextAreaElement>(root, 'textarea');
    expect(field.selectionStart).toBe(host.source().indexOf('After'));
    expect(document.activeElement).toBe(field);
    expect(api.render).not.toHaveBeenCalled();
  });

  it('cancels without editing the source and refuses to overwrite text changed while choosing', async () => {
    const { fixture, root, host } = await open();
    await choose(root, fixture);
    button(root, 'Cancel').click();
    await settle(fixture);
    expect(host.source()).toBe('BeforeAfter');
    await choose(root, fixture);
    host.source.set('A newer draft');
    await settle(fixture);
    button(root, 'Insert').click();
    await settle(fixture);
    expect(host.source()).toBe('A newer draft');
    expect(root.querySelector('.options bx-alert')?.textContent).toContain('The text changed');
  });

  it('restores the editing caret after a queued native close event has restored its opener', async () => {
    const { fixture, root, host } = await open();
    await choose(root, fixture);
    const dialog = find<HTMLDialogElement>(root, 'bx-dialog dialog');
    dialog.close = () => {
      dialog.removeAttribute('open');
      setTimeout(() => dialog.dispatchEvent(new Event('close')));
    };
    button(root, 'Insert').click();
    await settle(fixture);
    await new Promise(resolve => setTimeout(resolve));
    const field = find<HTMLTextAreaElement>(root, 'textarea');
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(host.source().indexOf('After'));
  });

  it.each(['A local alternative', ''])(
    'preserves the explicit alt override and caption through a link error: %s',
    async alt => {
      const { fixture, root, host } = await open();
      await choose(root, fixture);
      const fields = root.querySelectorAll<HTMLInputElement>('.options input');
      for (const [index, value] of [alt, 'An explicit caption', 'http://example.org'].entries()) {
        const field = fields[index];
        if (field === undefined) throw new Error('Missing image option');
        field.value = value;
        field.dispatchEvent(new Event('input'));
      }
      await settle(fixture);
      button(root, 'Insert').click();
      await settle(fixture);
      expect(host.source()).toBe('BeforeAfter');
      expect(root.querySelector('.options bx-alert')?.textContent).toContain(
        'Check the alternative',
      );
      expect(fields[0]?.value).toBe(alt);
      expect(fields[1]?.value).toBe('An explicit caption');
      const link = fields[2];
      if (link === undefined) throw new Error('Missing image link');
      link.value = 'https://example.org/story';
      link.dispatchEvent(new Event('input'));
      await settle(fixture);
      button(root, 'Insert').click();
      await settle(fixture);
      const json = /```bx-image\n([^\n]+)\n```/.exec(host.source())?.[1];
      expect(JSON.parse(json ?? '')).toEqual({
        id: asset.id,
        align: 'full',
        alt,
        caption: 'An explicit caption',
        link: 'https://example.org/story',
      });
      expect(host.source().endsWith('After')).toBe(true);
    },
  );

  it('renders unsaved source in its content locale and never presents a stale response as current', async () => {
    const response = new Subject<{ bodyHtml: string }>();
    api.render.mockReturnValueOnce(response);
    const { fixture, root, host } = await open();
    host.locale.set('fr');
    await settle(fixture);
    expect(root.querySelector('bx-blog-body-editor')?.getAttribute('lang')).toBe('en');
    expect(root.querySelector('bx-markdown-editor')?.getAttribute('lang')).toBe('fr');
    button(root, 'Preview').click();
    fixture.detectChanges();
    expect(api.render).toHaveBeenCalledWith('fr', 'BeforeAfter');
    host.source.set('Changed while preview loads');
    response.next({ bodyHtml: '<p>Old response.</p>' });
    response.complete();
    await settle(fixture);
    expect(root.textContent).not.toContain('Old response.');
    expect(root.textContent).toContain('Refresh the preview');
    button(root, 'Preview').click();
    await settle(fixture);
    expect(root.querySelector('section[lang="fr"]')?.textContent).toContain(
      'Rendered by the server.',
    );
    expect(host.source()).toBe('Changed while preview loads');
  });

  it('shows the preview over the whole page with a way back and a width switch', async () => {
    const { fixture, root } = await open();
    expect(root.querySelector('.preview')).toBeNull();
    button(root, 'Preview').click();
    await settle(fixture);
    const dialog = root.querySelector<HTMLDialogElement>('dialog[data-placement="fullscreen"]');
    expect(dialog?.open).toBe(true);
    expect(root.querySelector('.preview')?.getAttribute('data-width')).toBe('1440');
    button(root, '390').click();
    await settle(fixture);
    expect(root.querySelector('.preview')?.getAttribute('data-width')).toBe('390');
    expect(button(root, '390').getAttribute('aria-pressed')).toBe('true');
    button(root, 'Back to editing').click();
    await settle(fixture);
    expect(dialog?.open).toBe(false);
    expect(root.querySelector('.preview')).toBeNull();
  });

  it('preserves the draft after a preview error and permits a retry', async () => {
    const { fixture, root, host } = await open();
    button(root, 'Preview').click();
    await settle(fixture);
    expect(root.textContent).toContain('Rendered by the server.');
    api.render.mockReturnValueOnce(throwError(() => new Error('not shown to the operator')));
    button(root, 'Preview').click();
    await settle(fixture);
    expect(root.textContent).toContain('The preview could not be loaded. Try again.');
    expect(root.textContent).not.toContain('not shown to the operator');
    expect(root.textContent).not.toContain('Rendered by the server.');
    expect(host.source()).toBe('BeforeAfter');
    button(root, 'Preview').click();
    await settle(fixture);
    expect(root.textContent).toContain('Rendered by the server.');
  });

  it('removes insertion feedback when another operation starts and when the control is discarded', async () => {
    const { fixture, root } = await open();
    await choose(root, fixture);
    button(root, 'Insert').click();
    await settle(fixture);
    expect(toast.show).toHaveBeenCalledWith('Image inserted.', { kind: 'success', snackbar: true });
    button(root, 'Preview').click();
    await settle(fixture);
    expect(toast.dismiss).toHaveBeenCalledWith(1);
    await choose(root, fixture);
    button(root, 'Insert').click();
    await settle(fixture);
    fixture.destroy();
    expect(toast.dismiss).toHaveBeenLastCalledWith(2);
  });

  it('offers no media action without media.read and no editing or preview without blog.write', async () => {
    const { fixture, root, host } = await open();
    host.permissions.set(['blog.write']);
    await settle(fixture);
    expect(root.querySelector('bx-media-picker')).toBeNull();
    expect(root.querySelector('.tools')?.textContent).not.toContain('Insert image');
    host.permissions.set([]);
    await settle(fixture);
    expect(root.querySelector('.tools button')).toBeNull();
    expect(find<HTMLTextAreaElement>(root, 'textarea').readOnly).toBe(true);
    expect(api.render).not.toHaveBeenCalled();
  });
});

it('inserts an ordered gallery with localized live alt, explicit overrides and recoverable links at the caret', async () => {
  const { root, fixture, host } = await open();
  host.locale.set('fr');
  await settle(fixture);
  const field = find<HTMLTextAreaElement>(root, 'textarea');
  field.setSelectionRange(6, 11);
  field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  button(root, 'Insert gallery').click();
  await settle(fixture);
  find<HTMLButtonElement>(root, '.choose-media').click();
  await settle(fixture);
  const rows = root.querySelectorAll('fieldset.gallery-item');
  expect(rows.length).toBe(2);
  expect(rows[0]?.querySelector('legend')?.textContent).toContain('Second image');
  const inputs = rows[0]?.querySelectorAll<HTMLInputElement>('input');
  if (inputs?.[0] === undefined || inputs[1] === undefined || inputs[2] === undefined)
    throw new Error('Missing gallery placement fields');
  expect(inputs[0].value).toBe('Un atelier');
  for (const [index, value] of [
    [0, ''],
    [1, 'An explicit gallery caption'],
    [2, 'javascript:alert(1)'],
  ] as const) {
    const input = inputs[index];
    if (input === undefined) throw new Error('Missing gallery input');
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }
  await settle(fixture);
  button(root, 'Insert').click();
  await settle(fixture);
  expect(host.source()).toBe('BeforeAfter');
  expect(root.querySelector('bx-alert')).not.toBeNull();
  inputs[2].value = 'https://example.org/gallery';
  inputs[2].dispatchEvent(new Event('input'));
  await settle(fixture);
  button(root, 'Insert').click();
  await settle(fixture);
  expect(host.source()).toContain('Before');
  expect(host.source()).toContain('After');
  const json = /```bx-gallery\n([^\n]+)\n```/.exec(host.source())?.[1];
  if (json === undefined) throw new Error('Missing gallery block');
  expect(JSON.parse(json)).toEqual({
    items: [
      {
        id: '019abaaa-0000-7000-8000-000000000002',
        align: 'full',
        alt: '',
        caption: 'An explicit gallery caption',
        link: 'https://example.org/gallery',
      },
      { id: asset.id, align: 'full' },
    ],
  });
  expect(toast.show).toHaveBeenCalledWith('Gallery inserted.', { kind: 'success', snackbar: true });
});

it('cancels gallery placement options without changing the source', async () => {
  const { root, fixture, host } = await open();
  button(root, 'Insert gallery').click();
  await settle(fixture);
  find<HTMLButtonElement>(root, '.choose-media').click();
  await settle(fixture);
  button(root, 'Cancel').click();
  await settle(fixture);
  expect(host.source()).toBe('BeforeAfter');
  expect(api.render).not.toHaveBeenCalled();
});

it('edits an existing gallery by identity, preserves explicit alt and cancels without a source change', async () => {
  const { fixture, root, host } = await open();
  const first = {
    id: asset.id,
    alt: 'A studio',
    caption: 'Original caption',
    link: 'https://example.org/',
  };
  const second = { id: '019abaaa-0000-7000-8000-000000000002' };
  const original =
    'Before\n\n```bx-gallery\n' + JSON.stringify({ items: [first, second] }) + '\n```\n\nAfter';
  host.source.set(original);
  await settle(fixture);
  button(root, 'Edit gallery 1 (2 images)').click();
  await settle(fixture);
  expect(media.get).toHaveBeenCalledTimes(2);
  expect(find<HTMLInputElement>(root, '.gallery-item input').value).toBe('A studio');
  button(root.querySelectorAll('.gallery-item')[1] ?? root, 'Move earlier').click();
  await settle(fixture);
  button(root, 'Save gallery').click();
  await settle(fixture);
  expect(host.source()).toBe(
    'Before\n\n```bx-gallery\n' +
      JSON.stringify({
        items: [
          { id: second.id, align: 'full' },
          { id: first.id, align: 'full', alt: first.alt, caption: first.caption, link: first.link },
        ],
      }) +
      '\n```\n\nAfter',
  );
  const saved = host.source();
  button(root, 'Edit gallery 1 (2 images)').click();
  await settle(fixture);
  button(root.querySelectorAll('.gallery-item')[0] ?? root, 'Remove from gallery').click();
  await settle(fixture);
  button(root, 'Cancel').click();
  await settle(fixture);
  expect(host.source()).toBe(saved);
});

it('adds through the picker and keeps empty or concurrently changed galleries recoverable', async () => {
  const { fixture, root, host } = await open();
  button(root, 'Insert gallery').click();
  await settle(fixture);
  find<HTMLButtonElement>(root, '.choose-media').click();
  await settle(fixture);
  button(root, 'Add images').click();
  await settle(fixture);
  find<HTMLButtonElement>(root, '.choose-media').click();
  await settle(fixture);
  expect(root.querySelectorAll('.gallery-item')).toHaveLength(4);
  for (let i = 0; i < 4; i++) {
    button(root.querySelector('.gallery-item') ?? root, 'Remove from gallery').click();
    await settle(fixture);
  }
  expect(button(root, 'Insert').disabled).toBe(true);
  expect(root.textContent).toContain('Choose at least one image');
  button(root, 'Add images').click();
  await settle(fixture);
  find<HTMLButtonElement>(root, '.choose-media').click();
  await settle(fixture);
  host.source.set('A newer draft');
  await settle(fixture);
  button(root, 'Insert').click();
  await settle(fixture);
  expect(host.source()).toBe('A newer draft');
  expect(root.querySelector('.options bx-alert')?.textContent).toContain('The text changed');
});

it('preserves unavailable references and explicit empty alt while metadata loading fails', async () => {
  media.get.mockReturnValue(throwError(() => new Error('Unavailable')));
  const { fixture, root, host } = await open();
  host.source.set(
    '```bx-gallery\n' +
      JSON.stringify({ items: [{ id: asset.id, alt: '', caption: 'Keep this' }] }) +
      '\n```',
  );
  await settle(fixture);
  button(root, 'Edit gallery 1 (1 images)').click();
  await settle(fixture);
  expect(root.textContent).toContain('Library details are unavailable');
  button(root, 'Save gallery').click();
  await settle(fixture);
  expect(host.source()).toContain(
    JSON.stringify({ items: [{ id: asset.id, align: 'full', alt: '', caption: 'Keep this' }] }),
  );
});

it('allows removal of a trashed dark variant while retaining the ready light image and explicit metadata', async () => {
  const { fixture, root, host } = await open();
  const darkId = '019abaaa-0000-7000-8000-000000000002';
  media.get.mockImplementation(id => of({ ...asset, id, trashed: id === darkId }));
  host.source.set(
    '```bx-gallery\n' +
      JSON.stringify({
        items: [{ id: asset.id, darkId, alt: 'Keep alt', caption: 'Keep caption' }],
      }) +
      '\n```',
  );
  const original = host.source();
  await settle(fixture);
  button(root, 'Edit gallery 1 (1 images)').click();
  await settle(fixture);
  expect(root.textContent).toContain('This file is in the trash.');
  button(root, 'Save gallery').click();
  await settle(fixture);
  expect(host.source()).toBe(original);
  button(root.querySelector('.dark-variant') ?? root, 'Remove').click();
  await settle(fixture);
  button(root, 'Save gallery').click();
  await settle(fixture);
  const json = /```bx-gallery\n([^\n]+)\n```/.exec(host.source())?.[1];
  expect(JSON.parse(json ?? '')).toEqual({
    items: [{ id: asset.id, align: 'full', alt: 'Keep alt', caption: 'Keep caption' }],
  });
});

it('marks a trashed gallery member unavailable until it is restored or removed', async () => {
  const { fixture, root, host } = await open();
  media.get.mockReturnValueOnce(of({ ...asset, trashed: true }));
  host.source.set('\n\n```bx-gallery\n' + JSON.stringify({ items: [{ id: asset.id }] }) + '\n```');
  const original = host.source();
  await settle(fixture);
  button(root, 'Edit gallery 1 (1 images)').click();
  await settle(fixture);
  expect(root.textContent).toContain('This file is in the trash.');
  expect(root.textContent).toContain('The content cannot be saved');
  button(root, 'Save gallery').click();
  await settle(fixture);
  expect(host.source()).toBe(original);
  expect(root.querySelector('dialog[open]')).not.toBeNull();
});

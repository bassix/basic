import { DOCUMENT } from '@angular/common';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ApiError, MediaAdminApi, type MediaAsset } from '@basic/api';
import { FAKE_ADMIN, FAKE_MEDIA } from '@basic/api/fake';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { of, Subject, throwError } from 'rxjs';

import { ICON_PATHS } from '../../../../components/icon/icons';
import { polyfillDialog } from '../../../../testing/dialog';
import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { onGermanSite } from '../../../../testing/site-languages';
import { IMAGE_WORDS, provideCoreTexts, useLanguage } from '../../../../testing/texts';
import { mediaConflict } from '../../api/media-conflict';

import { MediaDetail } from './media-detail';

function mediaFixture(): MediaAsset {
  const item = FAKE_MEDIA[0];
  if (!item) throw new Error('Missing fixture');
  return item;
}
const item = mediaFixture();
const api = {
  get: jest.fn(),
  upload: jest.fn(),
  update: jest.fn(),
  usages: jest.fn(),
  remove: jest.fn(),
  trash: jest.fn(),
  restore: jest.fn(),
  release: jest.fn(),
  bulkItems: jest.fn(),
  regenerate: jest.fn(),
};
const released: MediaAsset = {
  ...item,
  releaseState: 'public',
  releaseRevision: 1,
  publicUrl: `/media/${item.id}/v1-${'a'.repeat(64)}/brand-banner-2400.webp`,
};
let fixture: ComponentFixture<MediaDetail>;
let host: HTMLElement;
function button(text: string): HTMLButtonElement {
  const value = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    item => item.textContent?.trim() === text,
  );
  if (!value) throw new Error(`Missing button ${text}`);
  return value;
}
async function edit(label: string, value: string): Promise<void> {
  const field = [...host.querySelectorAll<HTMLInputElement>('input')].find(input =>
    input.closest('bx-form-field')?.textContent?.includes(label),
  );
  if (!field) throw new Error(`Missing field ${label}`);
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
}
async function render(
  asset: MediaAsset = item,
  permissions: readonly string[] = FAKE_ADMIN.permissions,
): Promise<void> {
  TestBed.configureTestingModule({
    imports: [MediaDetail],
    providers: [
      provideCoreTexts(),
      { provide: MediaAdminApi, useValue: api },
      { provide: AdminSession, useValue: { me: () => null } },
    ],
  });
  await useLanguage();
  fixture = TestBed.createComponent(MediaDetail);
  fixture.componentRef.setInput('asset', asset);
  fixture.componentRef.setInput('permissions', permissions);
  host = fixture.nativeElement as HTMLElement;
  await settle(fixture);
}
describe('media detail', () => {
  beforeAll(polyfillDialog);
  beforeEach(() => {
    for (const method of Object.values(api)) method.mockReset();
    api.get.mockReturnValue(of(item));
    api.usages.mockReturnValue(
      of({
        items: [{ id: 'post', label: 'Using post', type: 'blog_post', href: '/admin/blog/post' }],
        revision: 'a'.repeat(64),
      }),
    );
    api.update.mockImplementation((_id: string, change: Partial<MediaAsset>) =>
      of({ ...item, ...change, version: 2 }),
    );
    api.remove.mockReturnValue(of(undefined));
    api.trash.mockReturnValue(of({ id: item.id, version: 2, trashed: true }));
    api.bulkItems.mockImplementation(
      (change: { items: readonly { id: string; version: number }[] }) =>
        of({
          results: [
            {
              id: item.id,
              status: 'ok',
              item: { ...released, version: (change.items[0]?.version ?? 0) + 1 },
            },
          ],
          summary: { ok: 1, unchanged: 0, failed: 0 },
        }),
    );
    api.release.mockImplementation((_id: string, version: number, grant: boolean) =>
      of({ ...(grant ? released : item), version: version + 1, releaseRevision: grant ? 1 : 2 }),
    );
  });
  it('shows the source module only when the image has an origin', async () => {
    await render({ ...item, origin: 'project_gallery' }, ['media.read']);
    const metadata = find(host, 'dl');
    const label = [...metadata.querySelectorAll('dt')].find(
      term => term.textContent === 'Source module',
    );
    expect(label?.nextElementSibling?.textContent).toBe('project_gallery');

    fixture.componentRef.setInput('asset', { ...item, origin: null });
    await settle(fixture);
    expect(metadata.textContent).not.toContain('Source module');
    expect(metadata.textContent).not.toContain('project_gallery');
  });
  it('shows facts and linked uses together with one access status and preserves the hints below them', async () => {
    await render({ ...item, folderPath: [{ id: 'folder', name: 'Campaign' }] });
    const summary = host.querySelector('.summary');
    expect(summary?.textContent).toContain('Campaign');
    expect(summary?.textContent).toContain('Not released');
    expect(summary?.textContent).not.toContain('Ready');
    expect(host.querySelectorAll('.detail [role="status"]')).toHaveLength(1);
    expect(host.querySelector('.usages a')?.getAttribute('href')).toBe('/admin/blog/post');
    expect(host.querySelector('h3 bx-badge')?.textContent?.trim()).toBe('1');
    expect([...host.querySelectorAll('bx-admin-hint')]).toHaveLength(2);
    expect(host.querySelector('.preview-access bx-admin-hint')).toBeNull();
  });
  it.each([
    { href: '/admin/content/pages/page', linked: true },
    { href: undefined, linked: false },
  ])(
    'renders an editorial usage as a link only when it has a destination: $linked',
    async ({ href, linked }) => {
      api.usages.mockReturnValue(
        of({
          items: [
            {
              id: 'content',
              label: 'Reference gallery',
              type: 'page',
              ...(href === undefined ? {} : { href }),
            },
          ],
          revision: 'a'.repeat(64),
        }),
      );
      await render();
      const usage = host.querySelector('.usages');
      expect(usage?.textContent).toContain('Reference gallery');
      expect(usage?.querySelectorAll('a').length).toBe(linked ? 1 : 0);
      if (linked) expect(usage?.querySelector('a')?.getAttribute('href')).toBe(href);
      else {
        expect(usage?.querySelector('[role="link"], [tabindex]')).toBeNull();
        expect(usage?.querySelector('.plain')?.tagName).toBe('SPAN');
      }
    },
  );
  it('prefills an empty title from the filename and saves it with the edited metadata', async () => {
    const untitled = { ...item, title: {}, filename: '  summer-trip.png' };
    await render(untitled);
    expect(host.querySelector<HTMLInputElement>('bx-input input')?.value).toBe('summer trip');
    await edit('Alt text', 'Summer');
    button('Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenCalledWith(
      item.id,
      expect.objectContaining({ title: { en: 'summer trip' } }),
    );
  });
  it('offers breaks only after - . and _ in the file name, so it never splits inside a word', async () => {
    await render({ ...item, filename: 'shots-protected_light.final.png' });
    const value = host.querySelector('dl dd');
    expect(value?.textContent).toBe('shots-protected_light.final.png');
    expect(value?.querySelectorAll('wbr')).toHaveLength(5);
    expect(
      [...(value?.childNodes ?? [])]
        .filter(node => node.nodeType === Node.TEXT_NODE)
        .map(node => node.textContent),
    ).toEqual(['shots-', 'protected_', 'light.', 'final.', 'png']);
  });
  it('offers the title as an alt text and stores it only when the editor takes it', async () => {
    const missing = { ...item, alt: {}, title: { en: 'Summer trip' } };
    await render(missing);
    const alt = (): HTMLInputElement | undefined =>
      [...host.querySelectorAll<HTMLInputElement>('input')].find(input =>
        input.closest('bx-form-field')?.textContent?.includes('Alt text'),
      );
    // Nothing is put into the field and nothing is waiting to be saved: the suggestion stands beside it.
    expect(alt()?.value).toBe('');
    expect(host.querySelector('.alt-state')?.textContent).toContain('Suggestion: “Summer trip”');
    expect(button('Save').disabled).toBe(true);
    // An image without an alt text is not released; the form says why the button rests.
    expect(button('Release preview').disabled).toBe(true);
    expect(host.textContent).toContain('An image without one cannot be released.');
    await edit('Title', 'Another title');
    button('Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenLastCalledWith(item.id, {
      version: 1,
      title: { en: 'Another title' },
      alt: {},
      caption: {},
    });
    button('Use suggestion').click();
    await settle(fixture);
    expect(alt()?.value).toBe('Another title');
    expect(host.querySelector('.alt-state')).toBeNull();
    button('Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenLastCalledWith(
      item.id,
      expect.objectContaining({ alt: { en: 'Another title' } }),
    );
    await edit('Alt text', '');
    button('Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenLastCalledWith(
      item.id,
      expect.objectContaining({ alt: { en: '' } }),
    );
    expect(button('Save').disabled).toBe(true);
    // A newer state of the file from outside is no edit of the form: nothing is waiting to be saved.
    fixture.componentRef.setInput('asset', {
      ...missing,
      title: { en: 'Another title' },
      alt: { en: '' },
      version: 3,
    });
    await settle(fixture);
    expect(button('Save').disabled).toBe(true);
  });
  it('suggests the words of the file name without a title and names an alt text that is the file name', async () => {
    await render({ ...item, alt: {}, title: {}, filename: 'IMG_2231.final.jpg' });
    expect(host.querySelector('.alt-state')?.textContent).toContain('Suggestion: “IMG 2231 final”');
    TestBed.resetTestingModule();
    await render({ ...item, alt: { en: 'img 2231  FINAL' }, filename: 'IMG_2231.final.jpg' });
    expect(host.querySelector('.alt-state')?.textContent?.trim()).toBe(
      'This alt text is the file name. Describe what the image shows.',
    );
    expect(host.querySelector('.alt-state button')).toBeNull();
    // It stays releasable: the text was stored when the upload still wrote it, and nothing removes it.
    expect(button('Release preview').disabled).toBe(false);
  });
  it('shows a reader neither the suggestion nor the hint about the file name', async () => {
    await render({ ...item, alt: {}, title: { en: 'Summer trip' } }, ['media.read']);
    expect(host.querySelector('.alt-state')).toBeNull();
    TestBed.resetTestingModule();
    await render({ ...item, alt: { en: 'brand banner' }, filename: 'brand-banner.png' }, [
      'media.read',
    ]);
    expect(host.querySelector('.alt-state')).toBeNull();
  });
  it.each([
    [
      'image',
      'Caption',
      'This text stays in the media library. Visitors do not see it, not even in a post with this image.',
    ],
    ['document', 'Description', 'This text stays in the media library. Visitors do not see it.'],
  ] as const)(
    'says at the text of an %s that visitors do not see it',
    async (kind, label, hint) => {
      await render({ ...item, kind });
      const field = [...host.querySelectorAll('bx-form-field')].find(
        row => row.querySelector('label')?.textContent?.trim() === label,
      );
      expect(field?.querySelector('.hint')?.textContent).toBe(hint);
    },
  );
  it('copies the link by id of a document for a text or a newsletter', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    const document: MediaAsset = {
      ...item,
      kind: 'document',
      title: { en: 'Price list [2026]' },
      alt: {},
      filename: 'prices.pdf',
      mime: 'application/pdf',
      variants: [],
    };
    await render(document);
    Object.defineProperty(TestBed.inject(DOCUMENT).defaultView?.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    button('Copy link for texts').click();
    await settle(fixture);
    expect(writeText).toHaveBeenCalledWith(`[Price list \\[2026\\]](media:${item.id})`);
    expect(host.querySelector('.alt-state')).toBeNull();
    TestBed.resetTestingModule();
    await render(item);
    expect(host.textContent).not.toContain('Copy link for texts');
  });
  it('shows a skeleton while usages load and no count for an unused file', async () => {
    const usages = new Subject<{ items: []; revision: string }>();
    await render();
    api.usages.mockReturnValue(usages);
    fixture.componentRef.setInput('asset', { ...item, id: 'pending-usage' });
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
    expect(host.querySelector('bx-skeleton')).not.toBeNull();
    usages.next({ items: [], revision: 'a'.repeat(64) });
    await settle(fixture);
    expect(host.querySelector('.usages')?.textContent).toContain('This image is not in use');
    expect(host.querySelector('h3 bx-badge')).toBeNull();
  });
  it('edits title, alt and caption, preserves dirty edits when closing and sends optimistic changes', async () => {
    await render();
    await edit('Title', 'Renamed');
    await edit('Alt text', 'A new description');
    await edit('Caption', 'A caption');
    button('Back to media library').click();
    await settle(fixture);
    expect(host.textContent).toContain('Unsaved changes');
    button('Cancel').click();
    await settle(fixture);
    button('Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenCalledWith(item.id, {
      version: 1,
      title: { en: 'Renamed' },
      alt: { en: 'A new description' },
      caption: { en: 'A caption' },
    });
    expect(host.querySelector('h2')?.textContent).toBe('Renamed');
    expect(TestBed.inject(ToastService).toasts()).toEqual([
      expect.objectContaining({ message: 'Image details saved.', snackbar: true }),
    ]);
    expect(host.textContent).not.toContain('Image details saved.');
  });
  it('regenerates a clean image, polls the real outcome and keeps release replacement explicit', async () => {
    const queued: MediaAsset = {
      ...released,
      version: 2,
      regeneration: { status: 'queued', attempts: 0, error: null },
    };
    const completed: MediaAsset = {
      ...queued,
      version: 3,
      releaseCurrent: false,
      regeneration: { status: 'succeeded', attempts: 1, error: null },
    };
    api.regenerate.mockReturnValue(of(queued));
    api.get.mockReturnValue(of(completed));
    await render(released);
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'queueMicrotask'] });
    try {
      button('Regenerate previews').click();
      await settle(fixture);
      expect(api.regenerate).toHaveBeenCalledWith(item.id, item.version);
      expect(host.textContent).toContain('Queued for regeneration.');
      expect(button('Regenerate previews').disabled).toBe(true);
      expect(api.release).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1000);
      await settle(fixture);
      expect(host.textContent).toContain('Previews regenerated.');
      expect(button('Regenerate previews').disabled).toBe(false);
      expect(host.textContent).toContain(
        'The public preview still uses the previously approved image.',
      );
      expect(api.release).not.toHaveBeenCalled();
      button('Release regenerated previews').click();
      await settle(fixture);
      expect(api.bulkItems).toHaveBeenCalledWith({
        action: 'release',
        items: [{ id: item.id, version: 3 }],
      });
    } finally {
      fixture.destroy();
      jest.useRealTimers();
    }
  });
  it('preserves dirty edits and requires conflict recovery when regeneration finishes in the background', async () => {
    const queued: MediaAsset = {
      ...item,
      version: 2,
      regeneration: { status: 'processing', attempts: 1, error: null },
    };
    const completed: MediaAsset = {
      ...queued,
      version: 4,
      title: { en: 'Another editor' },
      alt: { en: 'Concurrent description' },
      regeneration: { status: 'succeeded', attempts: 1, error: null },
    };
    api.get.mockReturnValue(of(completed));
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'queueMicrotask'] });
    try {
      await render(queued);
      await edit('Title', 'My unsaved title');
      jest.advanceTimersByTime(1000);
      await settle(fixture);
      expect(host.querySelector('input')?.value).toBe('My unsaved title');
      expect(host.textContent).toContain('Previews regenerated.');
      expect(button('Regenerate previews').disabled).toBe(true);
      button('Reapply my changes').click();
      await settle(fixture);
      expect(api.update).toHaveBeenCalledWith(item.id, {
        version: 4,
        title: { en: 'My unsaved title' },
        alt: {},
        caption: {},
      });
    } finally {
      fixture.destroy();
      jest.useRealTimers();
    }
  });
  it('shows missing-original recovery without hiding the old preview and enforces update permission', async () => {
    await render({
      ...item,
      regeneration: { status: 'failed', attempts: 1, error: 'original_missing' },
    });
    expect(host.textContent).toContain('The original is missing. Restore it, then retry.');
    expect(host.querySelector('img')?.getAttribute('src')).toBe(item.variants[0]?.url);
    expect(button('Regenerate previews').disabled).toBe(false);
    await edit('Title', 'Unsaved');
    expect(button('Regenerate previews').disabled).toBe(true);
    expect(host.textContent).toContain('Save or discard your changes before regenerating.');
    fixture.componentRef.setInput('permissions', ['media.read']);
    await settle(fixture);
    expect(
      [...host.querySelectorAll('button')].some(
        value => value.textContent?.trim() === 'Regenerate previews',
      ),
    ).toBe(false);
  });
  it('says why a new file of a public image without alt text was not put in place', async () => {
    await render({
      ...item,
      regeneration: { status: 'failed', attempts: 1, error: 'alt_missing' },
    });
    expect(host.textContent).toContain('The previous file stays public. Write an alt text, save');
    expect(button('Regenerate previews').disabled).toBe(false);
  });
  it('offers safe manual recovery after the pending generation lease expires', async () => {
    const interrupted: MediaAsset = {
      ...item,
      regeneration: {
        status: 'processing',
        attempts: 1,
        error: null,
        retryAt: Math.floor(Date.now() / 1000) - 1,
      },
    };
    api.regenerate.mockReturnValue(
      of({
        ...item,
        version: 2,
        regeneration: {
          status: 'queued',
          attempts: 0,
          error: null,
          retryAt: Math.floor(Date.now() / 1000) + 300,
        },
      }),
    );
    await render(interrupted);
    expect(host.textContent).toContain(
      'Processing may have been interrupted. You can retry safely',
    );
    expect(button('Regenerate previews').disabled).toBe(false);
    button('Regenerate previews').click();
    await settle(fixture);
    expect(api.regenerate).toHaveBeenCalledWith(item.id, item.version);
    expect(button('Regenerate previews').disabled).toBe(true);
  });
  it('keeps unsaved values on 409 and reapplies only edited fields over the latest version', async () => {
    api.update
      .mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'private canary' })))
      .mockImplementation((_id: string, change: object) => of({ ...item, ...change, version: 3 }));
    api.get.mockReturnValue(
      of({ ...item, version: 2, alt: { en: 'Another editor changed this' } }),
    );
    await render();
    await edit('Title', 'Keep my draft');
    button('Save').click();
    await settle(fixture);
    expect(host.querySelector('input')?.value).toBe('Keep my draft');
    expect(host.innerHTML).not.toContain('private canary');
    const notice = host.querySelector('.save-error');
    expect(document.activeElement).toBe(notice);
    expect(notice?.querySelector('[role="alert"]')?.textContent).toContain('Your edits are kept');
    button('Reapply my changes').click();
    await settle(fixture);
    expect(api.update).toHaveBeenLastCalledWith(item.id, {
      version: 2,
      title: { en: 'Keep my draft' },
      alt: {},
      caption: {},
    });
  });
  it('reloads the latest version only when explicitly requested', async () => {
    api.update.mockReturnValue(throwError(() => new ApiError(409)));
    api.get.mockReturnValue(of({ ...item, version: 2, title: { en: 'Latest title' } }));
    await render();
    await edit('Title', 'Draft');
    button('Save').click();
    await settle(fixture);
    button('Reload latest version').click();
    await settle(fixture);
    expect(host.querySelector('input')?.value).toBe('Latest title');
  });
  it('copies a public variant URL with feedback and gives a recoverable clipboard failure', async () => {
    await render(released);
    const copy = jest.fn().mockResolvedValue(undefined);
    const view = TestBed.inject(DOCUMENT).defaultView;
    if (!view) throw new Error('Missing view');
    Object.defineProperty(view.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: copy },
    });
    button('Copy public preview URL').click();
    await settle(fixture);
    expect(copy).toHaveBeenCalledWith(
      expect.stringContaining(released.publicUrl ?? 'missing-public-url'),
    );
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Image URL copied.');
    expect(api.release).not.toHaveBeenCalled();
    copy.mockRejectedValue(new Error('Private diagnostic'));
    button('Copy public preview URL').click();
    await settle(fixture);
    expect(host.textContent).toContain('Copy failed.');
    expect(host.innerHTML).not.toContain('Private diagnostic');
  });
  it('keeps protected previews usable without public copying and exposes the authorized original', async () => {
    await render();
    expect(host.textContent).toContain('Not released');
    expect(host.textContent).not.toContain('Copy public preview URL');
    expect(host.querySelector('img')?.getAttribute('src')).toBe(item.variants[0]?.url);
    expect(host.querySelector('a[download]')?.getAttribute('href')).toBe(item.originalUrl);
    await edit('Title', 'Unsaved');
    expect(button('Release preview').disabled).toBe(true);
    button('Release preview').click();
    expect(api.release).not.toHaveBeenCalled();
  });
  it('shows one preview status and keeps optional explanations below usage, folded until clicked', async () => {
    await render({ ...item, regeneration: { status: 'queued', attempts: 0, error: null } });
    const status = host.querySelector('[role="status"]');
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(status?.getAttribute('data-tone')).toBe('neutral');
    expect(status?.querySelector('bx-icon path')?.getAttribute('d')).toBe(ICON_PATHS.lock);
    expect(status?.textContent).toContain('Not released');
    const hints = host.querySelectorAll('bx-admin-hint');
    expect(hints).toHaveLength(2);
    for (const hint of hints) {
      const panel = hint.querySelector<HTMLElement>('[role="note"]');
      expect(panel?.hidden).toBe(true);
      const usage = host.querySelector('.usages');
      expect((usage?.compareDocumentPosition(hint) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        4,
      );
      hint.querySelector<HTMLButtonElement>('.toggle')?.click();
      await settle(fixture);
      expect(panel?.hidden).toBe(false);
    }
    fixture.componentRef.setInput('asset', released);
    await settle(fixture);
    expect(status?.getAttribute('data-tone')).toBe('success');
    expect(status?.textContent).toContain('Released');
    expect(api.release).not.toHaveBeenCalled();
  });
  it.each([
    ['application/pdf', '.pdf'],
    ['application/zip', '.zip'],
    ['application/gzip', '.tgz,.tar.gz,.gz'],
  ])('replaces %s after listing uses and releases separately', async (mime, accept) => {
    const asset: MediaAsset = {
      ...released,
      kind: 'document',
      mime,
      originalBytes: 987,
      variants: [],
      releaseCurrent: true,
    };
    const pending = {
      ...asset,
      originalBytes: 654,
      version: asset.version + 1,
      releaseCurrent: false,
    };
    api.upload.mockReturnValue(
      of({ type: 'progress', loaded: 2 }, { type: 'asset', asset: pending }),
    );
    api.release.mockReturnValue(of({ ...pending, releaseCurrent: true }));
    await render(asset, ['media.read', 'media.update', 'media.upload', 'media.publish']);
    expect(host.querySelector('.usages')?.textContent).toContain('Using post');
    const picker = find<HTMLInputElement>(host, 'input[type="file"]');
    expect(host.textContent).toContain('987');
    expect(picker.accept).toBe(accept);
    expect(button('Replace file').disabled).toBe(false);
    const file = new File(['prices'], 'list' + accept.split(',')[0], { type: mime });
    Object.defineProperty(picker, 'files', { value: [file] });
    picker.dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(api.upload).toHaveBeenCalledWith(file, null, {
      duplicateAction: 'replace',
      replaceId: asset.id,
      version: asset.version,
      operationId: expect.stringMatching(/^[a-f0-9-]{36}$/) as unknown,
    });
    expect(api.release).not.toHaveBeenCalled();
    expect(host.textContent).toContain('654');
    expect(host.textContent).not.toContain('987');
    expect(host.textContent).toContain('The previous file stays public');
    button('Release document').click();
    await settle(fixture);
    expect(api.release).toHaveBeenCalledWith(asset.id, pending.version, true);
  });
  it.each(['media.update', 'media.upload'])('hides replacement without %s', async missing => {
    await render(
      { ...item, kind: 'document', mime: 'application/pdf', variants: [] },
      ['media.read', 'media.update', 'media.upload'].filter(permission => permission !== missing),
    );
    expect(host.querySelector('input[type="file"]')).toBeNull();
  });
  it('shows a document as a download without image fields, previews or regeneration', async () => {
    const document: MediaAsset = {
      ...item,
      kind: 'document',
      width: 0,
      height: 0,
      variants: [],
      alt: {},
      mime: 'application/pdf',
      filename: 'catalogue.pdf',
    };
    await render(document);
    expect(host.querySelector('img')).toBeNull();
    expect(host.textContent).not.toContain('Alt text');
    expect(host.textContent).not.toContain('Regenerate previews');
    expect(host.textContent).not.toContain('Dimensions');
    expect(host.textContent).toContain('application/pdf');
    expect(host.querySelector('a[download]')?.getAttribute('href')).toBe(document.originalUrl);
    expect(button('Release document').disabled).toBe(false);
  });
  it('speaks of a document in every text of its detail view', async () => {
    const document: MediaAsset = {
      ...item,
      kind: 'document',
      variants: [],
      alt: {},
      mime: 'application/pdf',
      filename: 'catalogue.pdf',
    };
    api.usages.mockReturnValue(of({ items: [], revision: 'a'.repeat(64) }));
    await render(document);
    expect(find(host, 'section.detail').getAttribute('aria-label')).toBe('Document details');
    expect(host.textContent).toContain('This document is not in use');
    expect(host.textContent).toContain('Move document');
    button('Release document').click();
    await settle(fixture);
    expect(api.release).toHaveBeenCalledTimes(1);
  });
  it.each(SUPPORTED_LOCALES)('speaks of a document in its detail view in %s', async locale => {
    const document: MediaAsset = {
      ...item,
      kind: 'document',
      variants: [],
      title: {},
      alt: {},
      mime: 'application/pdf',
      filename: 'catalogue.pdf',
    };
    api.usages.mockReturnValue(of({ items: [], revision: 'a'.repeat(64) }));
    await render(document);
    await useLanguage(locale);
    for (const releaseState of ['protected', 'public'] as const) {
      fixture.componentRef.setInput('asset', { ...document, releaseState });
      await settle(fixture);
      // the closed dialogs of this view are about the document as well
      const names = [...host.querySelectorAll('[aria-label]')].map(node =>
        node.getAttribute('aria-label'),
      );
      expect([host.textContent, ...names].join(' | ')).not.toMatch(IMAGE_WORDS[locale]);
    }
  });
  it('says that the uses failed when only they cannot be loaded', async () => {
    api.usages.mockReturnValue(throwError(() => new ApiError(500)));
    await render();
    expect(host.textContent).toContain('The uses could not be loaded.');
    expect(host.textContent).not.toContain('Images could not be loaded.');
  });
  it('requires publish permission and ready state and never releases through metadata save', async () => {
    await render({ ...item, status: 'processing' });
    expect(button('Release preview').disabled).toBe(true);
    fixture.componentRef.setInput('asset', { ...item, status: 'failed' });
    await settle(fixture);
    expect(button('Release preview').disabled).toBe(true);
    fixture.componentRef.setInput('asset', item);
    fixture.componentRef.setInput('permissions', ['media.read', 'media.update']);
    await settle(fixture);
    expect(host.textContent).not.toContain('Release preview');
    await edit('Title', 'Saved but protected');
    button('Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.release).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Not released');
  });
  it('releases explicitly, prevents duplicate submissions and confirms revocation despite usages while retaining edits', async () => {
    const pending = new Subject<{
      results: { id: string; status: string; item: MediaAsset }[];
      summary: { ok: number; unchanged: number; failed: number };
    }>();
    api.bulkItems.mockReturnValueOnce(pending);
    await render();
    const changed = jest.fn();
    fixture.componentInstance.changed.subscribe(changed);
    button('Release preview').click();
    await settle(fixture);
    expect(host.querySelector<HTMLButtonElement>('.preview-access button')?.disabled).toBe(true);
    expect(api.bulkItems).toHaveBeenCalledTimes(1);
    expect(api.bulkItems).toHaveBeenCalledWith({
      action: 'release',
      items: [{ id: item.id, version: 1 }],
    });
    pending.next({
      results: [{ id: item.id, status: 'ok', item: { ...released, version: 2 } }],
      summary: { ok: 1, unchanged: 0, failed: 0 },
    });
    pending.complete();
    await settle(fixture);
    expect(host.textContent).toContain('Released');
    expect(button('Copy public preview URL').disabled).toBe(false);
    expect(changed).toHaveBeenCalledTimes(1);
    await edit('Title', 'Unsaved while revoking');
    button('Revoke preview').click();
    await settle(fixture);
    expect(host.textContent).toContain('Public pages using this image will lose their preview.');
    expect(host.textContent).toContain('Downloads, active streams');
    expect(api.release).not.toHaveBeenCalled();
    button('Confirm revocation').click();
    await settle(fixture);
    expect(api.release).toHaveBeenLastCalledWith(item.id, 2, false);
    expect(host.textContent).toContain('Not released');
    expect(host.textContent).not.toContain('Copy public preview URL');
    expect(host.querySelector('input')?.value).toBe('Unsaved while revoking');
    expect(api.update).not.toHaveBeenCalled();
    expect(changed).toHaveBeenCalledTimes(2);
  });
  it('reloads a release conflict while preserving dirty fields and requires an explicit fresh decision', async () => {
    api.release.mockReturnValueOnce(throwError(() => new ApiError(409)));
    api.get.mockReturnValue(of({ ...released, version: 5, alt: { en: 'New description' } }));
    await render(released);
    await edit('Title', 'Keep draft');
    button('Revoke preview').click();
    await settle(fixture);
    button('Confirm revocation').click();
    await settle(fixture);
    expect(host.textContent).toContain('Preview access changed.');
    expect(host.querySelector('input')?.value).toBe('Keep draft');
    button('Reload access state').click();
    await settle(fixture);
    expect(api.release).toHaveBeenCalledTimes(1);
    expect(api.update).not.toHaveBeenCalled();
    expect(host.querySelector('input')?.value).toBe('Keep draft');
    button('Revoke preview').click();
    await settle(fixture);
    button('Confirm revocation').click();
    await settle(fixture);
    expect(api.release).toHaveBeenLastCalledWith(item.id, 5, false);
  });
  it('lists usages and confirms deletion with the checked usage revision and version', async () => {
    await render();
    const closed = jest.fn();
    fixture.componentInstance.closed.subscribe(closed);
    button('Move to trash').click();
    await settle(fixture);
    expect(host.querySelector('dialog')?.textContent).toContain('Using post');
    expect(api.usages).toHaveBeenCalledWith(item.id, 'en');
    expect(host.querySelector('dialog')?.textContent).toContain('This can be undone.');
    expect(host.querySelector('dialog')?.textContent).toContain('Its usages stay intact.');
    expect(host.querySelector('dialog')?.textContent).toContain('restored and released again');
    expect(api.trash).not.toHaveBeenCalled();
    button('Confirm').click();
    await settle(fixture);
    expect(api.trash).toHaveBeenCalledWith(item.id, {
      version: 1,
      confirm: true,
      usageRevision: 'a'.repeat(64),
    });
    expect(closed).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('File moved to the trash.');
  });
  it('refuses a pending trash confirmation after lifecycle controls are disabled', async () => {
    await render();
    button('Move to trash').click();
    await settle(fixture);
    fixture.componentRef.setInput('lifecycle', false);
    await settle(fixture);
    expect(host.querySelector('.delete-action')).toBeNull();
    button('Confirm').click();
    await settle(fixture);
    expect(api.trash).not.toHaveBeenCalled();
    expect(api.remove).not.toHaveBeenCalled();
  });
  it('offers purge only for an explicit Trash context, never for a normal deep link', async () => {
    const trashed = { ...item, trashed: true, variants: [], originalUrl: null };
    api.get.mockReturnValue(of(trashed));
    await render(trashed);
    expect(host.querySelector('.delete-action')).toBeNull();
    fixture.componentRef.setInput('trashContext', true);
    await settle(fixture);
    button('Delete permanently').click();
    await settle(fixture);
    button('Confirm').click();
    await settle(fixture);
    expect(api.remove).toHaveBeenCalledWith(item.id, {
      version: 1,
      confirm: true,
      usageRevision: 'a'.repeat(64),
    });
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
      'Image permanently deleted.',
    );
    expect(api.trash).not.toHaveBeenCalled();
  });
  it('keeps trash metadata read-only and restores through a named confirmation without releasing it', async () => {
    const trashed = { ...item, trashed: true, originalUrl: null };
    api.get.mockReturnValue(of(trashed));
    api.restore.mockReturnValue(of({ id: item.id, version: 2, trashed: false }));
    await render(trashed);
    fixture.componentRef.setInput('trashContext', true);
    await settle(fixture);
    expect(
      [...host.querySelectorAll<HTMLInputElement>('input')].every(field => field.disabled),
    ).toBe(true);
    expect(host.textContent).not.toContain('Release preview');
    expect(host.textContent).not.toContain('Download original');
    expect(host.querySelectorAll('.preview-access')).toHaveLength(0);
    expect(host.textContent).not.toContain('Preview access');
    expect(host.textContent).not.toContain('Regenerate previews');
    button('Restore').click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('stays protected');
    expect(host.querySelector('dialog[open] h2')?.textContent).toContain('Restore');
    button('Confirm').click();
    await settle(fixture);
    expect(api.restore).toHaveBeenCalledWith(item.id, 1);
    expect(api.release).not.toHaveBeenCalled();
    expect(api.update).not.toHaveBeenCalled();
    expect(api.regenerate).not.toHaveBeenCalled();
  });
  it('explains root restoration when the former folder no longer exists', async () => {
    const trashed = { ...item, trashed: true, folderId: null, formerFolderName: '<Gone>' };
    api.get.mockReturnValue(of(trashed));
    await render(trashed);
    fixture.componentRef.setInput('trashContext', true);
    await settle(fixture);
    button('Restore').click();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain(
      'returns to the root because its folder ("<Gone>") no longer exists',
    );
    expect(host.querySelector('dialog[open] gone')).toBeNull();
    expect(api.restore).not.toHaveBeenCalled();
  });
  it('returns focus to Delete after cancelling an asynchronously loaded usage confirmation', async () => {
    await render();
    const usages = new Subject<{
      items: readonly { id: string; label: string; href: string }[];
      revision: string;
    }>();
    api.usages.mockReturnValueOnce(usages);
    const opener = button('Move to trash');
    opener.focus();
    opener.click();
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
    expect(opener.disabled).toBe(true);
    document.body.tabIndex = -1;
    document.body.focus();
    usages.next({ items: [], revision: 'a'.repeat(64) });
    usages.complete();
    await settle(fixture);
    button('Cancel').click();
    await settle(fixture);
    expect(document.activeElement).toBe(opener);
    expect(api.trash).not.toHaveBeenCalled();
    document.body.removeAttribute('tabindex');
  });
  it.each(['content', 'blog'])(
    'shows the refreshed /admin/%s post link after a 409',
    async path => {
      const id = '00000000-0000-4000-8000-000000000765';
      const href = '/admin/' + path + '/' + id;
      const media = mediaConflict({
        revision: 'b'.repeat(64),
        items: [
          { type: 'blog_post', id, label: 'New reference', href },
          { type: 'blog_post', id, label: 'Unsafe', href: '//foreign.invalid' + href },
        ],
      });
      api.trash.mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'in_use', media })));
      await render();
      button('Move to trash').click();
      await settle(fixture);
      button('Confirm').click();
      await settle(fixture);
      const dialog = host.querySelector('dialog[open]');
      expect(dialog?.querySelector('a')?.getAttribute('href')).toBe(href);
      expect(dialog?.textContent).toContain('New reference');
      expect(dialog?.textContent).not.toContain('Unsafe');
    },
  );
  it('reloads a deletion preview after a version conflict without discarding unsaved edits', async () => {
    api.trash
      .mockReturnValueOnce(throwError(() => new ApiError(409)))
      .mockReturnValue(of(undefined));
    api.get.mockReturnValue(of({ ...item, version: 4 }));
    await render();
    await edit('Title', 'Still unsaved');
    button('Move to trash').click();
    await settle(fixture);
    button('Confirm').click();
    await settle(fixture);
    button('Reload latest version').click();
    await settle(fixture);
    expect(host.querySelector('input')?.value).toBe('Still unsaved');
    button('Confirm').click();
    await settle(fixture);
    expect(api.trash).toHaveBeenLastCalledWith(item.id, {
      version: 4,
      confirm: true,
      usageRevision: 'a'.repeat(64),
    });
  });

  it('rejects a lifecycle-only bulk release response without replacing the asset', async () => {
    api.bulkItems.mockReturnValueOnce(
      of({
        results: [{ id: item.id, status: 'ok', item: { id: item.id, version: 2, trashed: false } }],
        summary: { ok: 1, unchanged: 0, failed: 0 },
      }),
    );
    await render();
    const updated = jest.fn();
    fixture.componentInstance.updated.subscribe(updated);
    button('Release preview').click();
    await settle(fixture);
    expect(host.textContent).toContain('Not released');
    expect(updated).not.toHaveBeenCalled();
    expect(api.release).not.toHaveBeenCalled();
    expect(button('Release preview').disabled).toBe(false);
  });

  it('keeps an image unreleased after a bulk alt-text refusal and offers conflict recovery for stale versions', async () => {
    api.bulkItems.mockReturnValueOnce(
      of({
        results: [{ id: item.id, status: 'failed', code: 'alt_missing' }],
        summary: { ok: 0, unchanged: 0, failed: 1 },
      }),
    );
    await render();
    const updated = jest.fn();
    fixture.componentInstance.updated.subscribe(updated);
    button('Release preview').click();
    await settle(fixture);
    expect(host.textContent).toContain('Alternative text is missing.');
    expect(host.textContent).toContain('Not released');
    expect(updated).not.toHaveBeenCalled();
    expect(api.release).not.toHaveBeenCalled();
    api.bulkItems.mockReturnValueOnce(
      of({
        results: [{ id: item.id, status: 'failed', code: 'version_conflict' }],
        summary: { ok: 0, unchanged: 0, failed: 1 },
      }),
    );
    button('Release preview').click();
    await settle(fixture);
    expect(host.textContent).toContain('Preview access changed.');
    expect(button('Reload access state').disabled).toBe(false);
  });

  it.each([
    [
      'the proposal for a file without a name',
      null,
      [{ id: item.id, version: 1, name: 'brand-banner' }],
    ],
    ['no name for a file that has one', 'first', [{ id: item.id, version: 1 }]],
  ])(
    'sends %s with the release, because the server derives none',
    async (_case, publicName, items) => {
      api.bulkItems.mockReturnValueOnce(new Subject());
      await render({ ...item, publicName, publicNameSuggestion: 'brand-banner' });
      button('Release preview').click();
      await settle(fixture);
      expect(api.bulkItems).toHaveBeenCalledWith({ action: 'release', items });
    },
  );
  it('sends the proposal with the release of a document, and no name with its withdrawal', async () => {
    const document: MediaAsset = {
      ...item,
      kind: 'document',
      variants: [],
      mime: 'application/pdf',
      publicName: null,
      publicNameSuggestion: 'price-list',
    };
    api.release.mockReturnValueOnce(
      of({ ...document, releaseState: 'public', publicName: 'price-list', version: 2 }),
    );
    await render(document);
    host.querySelector<HTMLButtonElement>('.preview-access button')?.click();
    await settle(fixture);
    expect(api.release).toHaveBeenLastCalledWith(item.id, 1, true, 'price-list');
    expect(api.bulkItems).not.toHaveBeenCalled();
  });
  it('shows the title that the release of a document makes public', async () => {
    await render({ ...item, kind: 'document', title: { en: 'Kuendigung Mueller' }, alt: {} });
    expect(host.querySelector('.preview-access')?.textContent).toContain(
      'The release makes the title “Kuendigung Mueller” public with the file.',
    );
  });
  it('fills the field with the proposal before a release, stores it only when the editor changes it', async () => {
    await render({ ...item, publicName: null, publicNameSuggestion: 'brand-banner' });
    const field = (): string => host.querySelector('.public-name')?.textContent ?? '';
    const input = (): HTMLInputElement | null =>
      host.querySelector<HTMLInputElement>('.public-name input');
    expect(field()).toContain('Public file name');
    expect(field()).toContain('Letters a to z, digits and hyphens');
    // The field is filled with the proposal and says so; the same name stands beside the release button.
    expect(input()?.value).toBe('brand-banner');
    expect(host.querySelector('.name-state')?.textContent).toContain('This name is a proposal.');
    expect(host.querySelector('.release-name')?.textContent).toContain(
      'under the name “brand-banner”',
    );
    // Nothing is public yet, so there is no address to preview.
    expect(host.querySelector('.address-preview')).toBeNull();
    expect(button('Save').disabled).toBe(true);
    // Saving another field leaves the proposal out: the release sets the name, from the texts as they are then.
    await edit('Caption', 'A new caption');
    button('Save').click();
    await settle(fixture);
    const calls = api.update.mock.calls as unknown as readonly (readonly [string, object])[];
    expect(calls[0]?.[0]).toBe(item.id);
    expect(Object.keys(calls[0]?.[1] ?? {})).toContain('caption');
    expect(Object.keys(calls[0]?.[1] ?? {})).not.toContain('publicName');
    // A name the editor writes is stored as it stands in the field.
    await edit('Public file name', 'banner-2026');
    expect(host.querySelector('.name-state')).toBeNull();
    api.update.mockReturnValueOnce(
      of({ ...item, publicName: 'banner-2026', publicNameSuggestion: 'brand-banner', version: 3 }),
    );
    button('Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenCalledTimes(2);
    expect(api.update).toHaveBeenLastCalledWith(
      item.id,
      expect.objectContaining({ publicName: 'banner-2026' }),
    );
    expect(host.querySelector('.release-name')?.textContent).toContain(
      'under the name “banner-2026”',
    );
    expect(button('Save').disabled).toBe(true);
  });

  it('converts what is typed when the field is left and reports only what it cannot convert', async () => {
    await render({ ...item, publicName: null, publicNameSuggestion: 'brand-banner' });
    const field = (): string => host.querySelector('.public-name')?.textContent ?? '';
    const input = (): HTMLInputElement => {
      const element = host.querySelector<HTMLInputElement>('.public-name input');
      if (!element) throw new Error('Missing name field');
      return element;
    };
    const leave = async (): Promise<void> => {
      input().dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      await settle(fixture);
    };
    // No message while typing, not even at a hyphen that still waits for its next letter.
    for (const typing of ['t', 'team-', 'Unser Team 2026', 'bränd']) {
      await edit('Public file name', typing);
      expect(field()).not.toContain('cannot be turned into a name');
      expect(input().getAttribute('aria-invalid')).not.toBe('true');
    }
    await edit('Public file name', 'Our Team 2026');
    await leave();
    expect(input().value).toBe('our-team-2026');
    expect(button('Save').disabled).toBe(false);
    // A typed text has no language: it follows the German rule on a site whose default language is German.
    for (const [site, name] of [
      ['de', 'gruesse'],
      ['en', 'grusse'],
    ] as const) {
      fixture.componentRef.setInput('defaultLocale', site);
      await edit('Public file name', 'Grüße');
      await leave();
      expect(input().value).toBe(name);
    }
    // A text without a to z cannot be converted: the field keeps it and says which letters it means.
    await edit('Public file name', '漢字');
    await leave();
    expect(input().value).toBe('漢字');
    expect(field()).toContain('Use the letters a to z, without umlauts or accents');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(button('Save').disabled).toBe(true);
    // The message goes as soon as the text changes.
    await edit('Public file name', '漢字 team');
    expect(field()).not.toContain('Use the letters a to z');
    // An e-mail address is refused with its reason before a conversion could hide it.
    await edit('Public file name', 'jane.doe@example.invalid');
    await leave();
    expect(input().value).toBe('jane.doe@example.invalid');
    expect(field()).toContain('must not contain an e-mail address or a telephone number');
    // So is a telephone number that shows only by its plus: without it, the server would take the digits for a name.
    for (const number of ['+49 211 7654321', 'Team +49 (211) 7654321', '+ 49 211 7654321']) {
      await edit('Public file name', number);
      await leave();
      expect(input().value).toBe(number);
      expect(field()).toContain('must not contain an e-mail address or a telephone number');
      expect(button('Save').disabled).toBe(true);
    }
    // A plus that belongs to ordinary words is dropped like any other sign.
    for (const [text, name] of [
      ['Team + Studio', 'team-studio'],
      ['Version +1', 'version-1'],
      ['Temperatur +5 bis +12', 'temperatur-5-bis-12'],
    ] as const) {
      await edit('Public file name', text);
      await leave();
      expect(input().value).toBe(name);
    }
    expect(api.update).not.toHaveBeenCalled();
  });

  it('settles the name at a save without leaving the field and sends nothing it cannot convert', async () => {
    await render({ ...item, publicName: null, publicNameSuggestion: 'brand-banner' });
    const form = host.querySelector('form');
    if (!form) throw new Error('Missing form');
    // Enter in the field submits the form: the guard in save() is the one that counts.
    await edit('Public file name', '☃ 漢字');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle(fixture);
    expect(api.update).not.toHaveBeenCalled();
    expect(host.querySelector('.public-name')?.textContent).toContain('Use the letters a to z');
    await edit('Public file name', '+49 211 7654321');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle(fixture);
    expect(api.update).not.toHaveBeenCalled();
    expect(host.querySelector('.public-name')?.textContent).toContain('a telephone number');
    await edit('Public file name', 'Spring Sale');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle(fixture);
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.update).toHaveBeenLastCalledWith(
      item.id,
      expect.objectContaining({ publicName: 'spring-sale' }),
    );
  });

  it('previews the address of a rename, takes a name away and shows a refusal of the server at the field', async () => {
    const named: MediaAsset = {
      ...released,
      publicName: 'brand-banner',
      publicNameSuggestion: 'brand-banner',
    };
    await render(named);
    const preview = (): string => host.querySelector('.address-preview')?.textContent ?? '';
    const address = (): string | null | undefined =>
      host.querySelector('.address-preview code')?.textContent;
    expect(address()).toBe(named.publicUrl);
    expect(preview()).not.toContain('keeps working');
    expect(host.querySelector('.address-preview')?.getAttribute('aria-live')).toBe('polite');
    expect(
      host.querySelector('.public-name input')?.getAttribute('aria-describedby') ?? '',
    ).toContain('media-public-address');
    // The name is public already: the note at the release button is for files that are not.
    expect(host.querySelector('.release-name')).toBeNull();
    expect(host.querySelector('.name-state')).toBeNull();
    await edit('Public file name', 'spring-sale');
    expect(address()).toBe(`/media/${item.id}/v1-${'a'.repeat(64)}/spring-sale-2400.webp`);
    expect(preview()).toContain('keeps working and leads to the new one');
    // Ordinary words show the address of the name they become, while they are typed.
    await edit('Public file name', 'Spring Sale');
    expect(address()).toBe(`/media/${item.id}/v1-${'a'.repeat(64)}/spring-sale-2400.webp`);
    // While the text cannot become a name, the address in force stays.
    await edit('Public file name', 'sale@example.org');
    expect(address()).toBe(named.publicUrl);
    expect(preview()).not.toContain('keeps working');
    await edit('Public file name', 'call-0211-7654321');
    api.update.mockReturnValueOnce(
      throwError(
        () => new ApiError(422, { violations: [{ field: 'publicName', code: 'contact_data' }] }),
      ),
    );
    button('Save').click();
    await settle(fixture);
    expect(host.querySelector('.public-name')?.textContent).toContain(
      'must not contain an e-mail address or a telephone number',
    );
    expect(host.querySelector('.save-error')).toBeNull();
    expect(button('Save').disabled).toBe(true);
    // Emptied: the file has no name then, and the preview shows the plain address it will have.
    await edit('Public file name', '');
    expect(host.querySelector('.public-name')?.textContent).not.toContain('must not contain');
    expect(address()).toBe(`/media/${item.id}/v1-${'a'.repeat(64)}/2400.webp`);
    expect(preview()).toContain('keeps working and leads to the new one');
    const plain: MediaAsset = {
      ...named,
      publicName: null,
      publicUrl: `/media/${item.id}/v1-${'a'.repeat(64)}/2400.webp`,
      version: 2,
    };
    api.update.mockReturnValueOnce(of(plain));
    button('Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenLastCalledWith(
      item.id,
      expect.objectContaining({ publicName: null }),
    );
    // Public without a name: the field stays empty and shows the address in force, not a proposal.
    expect(host.querySelector<HTMLInputElement>('.public-name input')?.value).toBe('');
    expect(address()).toBe(plain.publicUrl);
    expect(host.querySelector('.name-state')?.textContent).toContain(
      'This file is public without a name.',
    );
  });

  it('offers the proposal for a file that is public without a name and saves it only on request', async () => {
    const plain: MediaAsset = {
      ...released,
      publicName: null,
      publicNameSuggestion: 'brand-banner',
      publicUrl: `/media/${item.id}/v1-${'a'.repeat(64)}/2400.webp`,
    };
    await render(plain);
    const input = (): HTMLInputElement | null =>
      host.querySelector<HTMLInputElement>('.public-name input');
    expect(input()?.value).toBe('');
    expect(host.querySelector('.address-preview code')?.textContent).toBe(plain.publicUrl);
    expect(host.querySelector('.address-preview')?.textContent).not.toContain('keeps working');
    // Another field is saved: the file stays without a name.
    await edit('Caption', 'A new caption');
    api.update.mockReturnValueOnce(of({ ...plain, caption: { en: 'A new caption' }, version: 2 }));
    button('Save').click();
    await settle(fixture);
    const calls = api.update.mock.calls as unknown as readonly (readonly [string, object])[];
    expect(Object.keys(calls[0]?.[1] ?? {})).not.toContain('publicName');
    expect(input()?.value).toBe('');
    // The proposal goes into the field on request, shows its address, and is saved like a typed name.
    button('Use “brand-banner”').click();
    await settle(fixture);
    expect(input()?.value).toBe('brand-banner');
    expect(host.querySelector('.address-preview code')?.textContent).toBe(
      `/media/${item.id}/v1-${'a'.repeat(64)}/brand-banner-2400.webp`,
    );
    expect(host.querySelector('.address-preview')?.textContent).toContain('keeps working');
    button('Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenLastCalledWith(
      item.id,
      expect.objectContaining({ publicName: 'brand-banner' }),
    );
  });

  it('moves no line of the form when the field is left, so a click on Save right after typing words is not lost', async () => {
    const plain: MediaAsset = {
      ...released,
      publicName: null,
      publicNameSuggestion: 'brand-banner',
      publicUrl: `/media/${item.id}/v1-${'a'.repeat(64)}/2400.webp`,
    };
    await render(plain);
    const input = host.querySelector<HTMLInputElement>('.public-name input');
    if (!input) throw new Error('Missing name field');
    // Every element between the field and the buttons, with its text: what the reader sees and what takes room.
    const lines = (): string[] =>
      Array.from(
        host.querySelectorAll('.name-state, .address-preview, .public-name [role="alert"]'),
      ).map(line => `${line.className}: ${(line.textContent ?? '').replace(/\s+/g, ' ').trim()}`);
    await edit('Public file name', 'Unser Team 2026');
    // The address of the name the words become and the note about the old address stand there while typing.
    expect(host.querySelector('.address-preview code')?.textContent).toBe(
      `/media/${item.id}/v1-${'a'.repeat(64)}/unser-team-2026-2400.webp`,
    );
    expect(host.querySelector('.address-preview')?.textContent).toContain('keeps working');
    const typed = lines();
    expect(typed).toHaveLength(1);
    // The mouse button goes down on Save: the field loses the focus and converts the text. Nothing else changes.
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle(fixture);
    expect(input.value).toBe('unser-team-2026');
    expect(lines()).toEqual(typed);
    api.update.mockReturnValueOnce(
      of({
        ...plain,
        publicName: 'unser-team-2026',
        publicUrl: `/media/${item.id}/v1-${'a'.repeat(64)}/unser-team-2026-2400.webp`,
        version: 2,
      }),
    );
    button('Save').click();
    await settle(fixture);
    expect(api.update).toHaveBeenLastCalledWith(
      item.id,
      expect.objectContaining({ publicName: 'unser-team-2026' }),
    );
  });

  it('shows the proposal line already for words that become the proposal, on a file that is not public', async () => {
    await render({ ...item, publicName: null, publicNameSuggestion: 'brand-banner' });
    const input = host.querySelector<HTMLInputElement>('.public-name input');
    if (!input) throw new Error('Missing name field');
    const state = (): string => host.querySelector('.name-state')?.textContent?.trim() ?? '';
    const proposed = state();
    expect(proposed).not.toBe('');
    await edit('Public file name', 'Brand Banner 2');
    expect(state()).toBe('');
    await edit('Public file name', 'Brand Banner');
    expect(state()).toBe(proposed);
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle(fixture);
    expect(input.value).toBe('brand-banner');
    expect(state()).toBe(proposed);
  });

  it('shows the name line when new previews of a public file without a name are released', async () => {
    await render({
      ...released,
      releaseCurrent: false,
      publicName: null,
      publicNameSuggestion: 'brand-banner',
      publicUrl: `/media/${item.id}/v1-${'a'.repeat(64)}/2400.webp`,
    });
    expect(host.querySelector('.release-name')?.textContent).toContain(
      'under the name “brand-banner”',
    );
  });

  it('keeps a typed public file name through a version conflict and shows it read-only without the right to edit', async () => {
    await render({ ...item, publicName: 'first', publicNameSuggestion: 'brand-banner' });
    await edit('Public file name', 'mine');
    api.update.mockReturnValueOnce(throwError(() => new ApiError(409)));
    button('Save').click();
    await settle(fixture);
    expect(host.textContent).toContain('This item has changed.');
    // Reapply: the other editor's version is loaded, the typed name is kept and sent with the new version.
    api.get.mockReturnValueOnce(of({ ...item, publicName: 'theirs', version: 5 }));
    api.update.mockReturnValueOnce(of({ ...item, publicName: 'mine', version: 6 }));
    button('Reapply my changes').click();
    await settle(fixture);
    expect(api.update).toHaveBeenLastCalledWith(
      item.id,
      expect.objectContaining({ version: 5, publicName: 'mine' }),
    );
    TestBed.resetTestingModule();
    await render({ ...item, publicName: 'first', publicNameSuggestion: 'brand-banner' }, [
      'media.read',
    ]);
    const input = host.querySelector<HTMLInputElement>('.public-name input');
    expect([input?.value, input?.disabled]).toEqual(['first', true]);
    // A reader cannot follow the advice, so the field gives none.
    expect(host.querySelector('.public-name')?.textContent).not.toContain('Letters a to z');
    expect(host.querySelector('.name-state')).toBeNull();
  });

  it('blocks browser unload only while metadata is unsaved or a request is running', async () => {
    const pendingSave = new Subject<MediaAsset>();
    const pendingRelease = new Subject<{
      results: { id: string; status: string; item: MediaAsset }[];
      summary: { ok: number; unchanged: number; failed: number };
    }>();
    api.update.mockReturnValueOnce(pendingSave);
    api.bulkItems.mockReturnValueOnce(pendingRelease);
    await render();
    const view = TestBed.inject(DOCUMENT).defaultView;
    if (!view) throw new Error('Missing view');
    const unload = (): Event => {
      const event = new Event('beforeunload', { cancelable: true });
      view.dispatchEvent(event);
      return event;
    };
    expect(unload().defaultPrevented).toBe(false);
    await edit('Title', 'Unsaved');
    expect(unload().defaultPrevented).toBe(true);
    button('Save').click();
    await settle(fixture);
    expect(unload().defaultPrevented).toBe(true);
    pendingSave.next({ ...item, title: { en: 'Unsaved' }, version: 2 });
    pendingSave.complete();
    await settle(fixture);
    expect(unload().defaultPrevented).toBe(false);
    button('Release preview').click();
    await settle(fixture);
    expect(unload().defaultPrevented).toBe(true);
    pendingRelease.next({
      results: [{ id: item.id, status: 'ok', item: { ...released, version: 3 } }],
      summary: { ok: 1, unchanged: 0, failed: 0 },
    });
    pendingRelease.complete();
    await settle(fixture);
    expect(unload().defaultPrevented).toBe(false);
  });
});

it('opens the first language of the site in an English administration and keeps a chosen one (issue 3053)', () =>
  onGermanSite(async () => {
    api.usages.mockReturnValue(of({ items: [], revision: 'a'.repeat(64) }));
    await render();
    fixture.componentRef.setInput('locale', 'en');
    await settle(fixture);
    const languages = (): HTMLSelectElement => {
      const found = [...host.querySelectorAll('select')].find(select =>
        [...select.options].some(option => option.text.trim() === 'Deutsch'),
      );
      if (!found) throw new Error('Missing language choice');
      return found;
    };
    expect(languages().value).toBe('de');
    languages().value = 'en';
    languages().dispatchEvent(new Event('change', { bubbles: true }));
    fixture.componentRef.setInput('asset', { ...item, version: item.version + 1 });
    await settle(fixture);
    expect(languages().value).toBe('en');
  }));

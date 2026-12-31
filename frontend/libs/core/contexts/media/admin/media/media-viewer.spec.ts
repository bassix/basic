import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ApiError, MediaAdminApi, type MediaAsset, type MediaPage } from '@basic/api';
import { FAKE_ADMIN, FAKE_MEDIA } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { MediaDetail } from './media-detail';
import { MediaViewer, type MediaViewerContext } from './media-viewer';

const mediaAt = (index: number): MediaAsset => {
  const asset = FAKE_MEDIA[index];
  if (!asset) throw new Error(`Missing media fixture ${index}`);
  return asset;
};
const first = mediaAt(0);
const second = mediaAt(1);
const third: MediaAsset = { ...first, id: 'third', title: { en: 'Third image' } };
const initial: MediaPage = { items: [first, second], total: 3, page: 1, pages: 2 };
const last: MediaPage = { items: [third], total: 3, page: 2, pages: 2 };
const query = {
  q: 'actual query',
  folder: 'root',
  scope: 'all' as const,
  sort: 'name' as const,
  order: 'asc' as const,
  limit: 2,
};
const api = {
  list: jest.fn(),
  get: jest.fn(),
  update: jest.fn(),
  usages: jest.fn(),
  trash: jest.fn(),
  remove: jest.fn(),
};
let fixture: ComponentFixture<MediaViewer>;
let host: HTMLElement;
function action(name: string): HTMLButtonElement {
  const button = [
    ...host.querySelectorAll<HTMLButtonElement>('dialog[open] button'),
    ...host.querySelectorAll<HTMLButtonElement>('button'),
  ].find(
    button => button.getAttribute('aria-label') === name || button.textContent?.trim() === name,
  );
  if (!button) throw new Error(`Missing action ${name}`);
  return button;
}
async function render(
  assetId = first.id,
  permissions: readonly string[] = FAKE_ADMIN.permissions,
): Promise<void> {
  TestBed.configureTestingModule({
    imports: [MediaViewer],
    providers: [
      provideCoreTexts(),
      { provide: MediaAdminApi, useValue: api },
      { provide: AdminSession, useValue: { me: () => null } },
    ],
  });
  await useLanguage();
  fixture = TestBed.createComponent(MediaViewer);
  const context: MediaViewerContext = { assetId, query, page: initial };
  fixture.componentRef.setInput('context', context);
  fixture.componentRef.setInput('permissions', permissions);
  fixture.componentRef.setInput('locale', 'en');
  fixture.componentRef.setInput('defaultLocale', 'en');
  host = fixture.nativeElement as HTMLElement;
  await settle(fixture);
}
async function click(name: string): Promise<void> {
  action(name).click();
  await settle(fixture);
}
async function draft(value: string): Promise<HTMLInputElement> {
  const input = host.querySelector<HTMLInputElement>('bx-media-detail input');
  if (!input) throw new Error('Missing title field');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
  return input;
}
function key(
  key: string,
  target: HTMLElement = host.querySelector<HTMLElement>('[role=dialog]') ?? host,
): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}
describe('real Media viewer context and guards', () => {
  beforeAll(polyfillDialog);
  beforeEach(() => {
    for (const method of Object.values(api)) method.mockReset();
    api.list.mockReturnValue(of(last));
    api.get.mockReturnValue(of(first));
    api.usages.mockReturnValue(of({ items: [], revision: 'a'.repeat(64) }));
  });
  it('uses the exact filtered order across a real page boundary and returns to the previous page end', async () => {
    await render();
    expect(action('Previous image').disabled).toBe(true);
    const sizedQuery = { ...query, limit: 24 };
    const sizedInitial = {
      items: [
        ...Array.from({ length: 22 }, (_, index) => ({ ...first, id: `boundary-${index}` })),
        first,
        second,
      ],
      total: 25,
      page: 1,
      pages: 2,
    };
    const context: MediaViewerContext = {
      assetId: first.id,
      query: sizedQuery,
      page: sizedInitial,
    };
    fixture.componentRef.setInput('context', context);
    api.list.mockReturnValue(of({ items: [third], total: 25, page: 2, pages: 2 }));
    await settle(fixture);
    const closed = jest.fn();
    fixture.componentInstance.closed.subscribe(closed);
    expect(host.querySelector('footer [role=status]')?.textContent).toContain('23 of 25');
    expect(action('Previous image').disabled).toBe(false);
    await click('Next image');
    expect(host.querySelector('header h2')?.textContent).toBe('Colour study');
    expect(api.list).not.toHaveBeenCalled();
    await click('Next image');
    expect(api.list).toHaveBeenLastCalledWith({ ...sizedQuery, page: 2 });
    expect(host.querySelector('header h2')?.textContent).toBe('Third image');
    expect(action('Next image').disabled).toBe(true);
    expect(host.querySelector('footer [role=status]')?.textContent).toContain('25 of 25');
    api.list.mockReturnValue(of(sizedInitial));
    await click('Previous image');
    expect(api.list).toHaveBeenLastCalledWith({ ...sizedQuery, page: 1 });
    expect(host.querySelector('header h2')?.textContent).toBe('Colour study');
    expect(host.querySelector('footer [role=status]')?.textContent).toContain('24 of 25');
    await click('Close image viewer');
    expect(closed).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.context()).toEqual(context);
  });
  it('speaks of a document while it shows one, and of an image again after it', async () => {
    const document: MediaAsset = { ...first, kind: 'document', variants: [], alt: {} };
    api.get.mockReturnValue(of(document));
    await render();
    fixture.componentRef.setInput('context', {
      assetId: document.id,
      query,
      page: { ...initial, items: [document, second] },
    });
    await settle(fixture);
    const names = (): string[] =>
      [...host.querySelectorAll('[aria-label]')].map(node => node.getAttribute('aria-label') ?? '');
    expect(names()).toEqual(
      expect.arrayContaining(['Close document view', 'Previous file', 'Next file']),
    );
    expect(names().filter(name => /\bimages?\b/i.test(name))).toEqual([]);
    api.get.mockReturnValue(of(second));
    await click('Next file');
    expect(names()).toEqual(expect.arrayContaining(['Close image viewer', 'Previous image']));
  });
  it('ignores a stale neighboring-page response after a later keyboard navigation', async () => {
    const pending = new Subject<MediaPage>();
    api.list.mockReturnValue(pending);
    await render(second.id);
    action('Next image').click();
    await settle(fixture);
    expect(api.list).toHaveBeenCalledWith({ ...query, page: 2 });
    key('ArrowLeft');
    await settle(fixture);
    expect(host.querySelector('header h2')?.textContent).toBe('Brand banner');
    pending.next(last);
    pending.complete();
    await settle(fixture);
    expect(host.querySelector('header h2')?.textContent).toBe('Brand banner');
  });
  it('keeps the current image on errors, retries the same query, and handles a changed empty boundary honestly', async () => {
    api.list.mockReturnValue(throwError(() => new ApiError(503)));
    await render(second.id);
    await click('Next image');
    expect(host.querySelector('bx-alert')?.textContent).toContain('Images could not be loaded.');
    expect(host.querySelector('header h2')?.textContent).toBe('Colour study');
    api.list.mockReturnValue(of({ items: [], total: 2, page: 2, pages: 1 }));
    await click('Retry');
    expect(api.list).toHaveBeenLastCalledWith({ ...query, page: 2 });
    expect(host.querySelector('bx-alert')?.textContent).toContain('The results have changed.');
    expect(action('Next image').disabled).toBe(true);
    expect(action('Previous image').disabled).toBe(false);
    api.list.mockReturnValue(of(last));
    await click('Retry');
    expect(host.querySelector('header h2')?.textContent).toBe('Third image');
  });
  it('cancels pending navigation when closing and never applies its late response', async () => {
    const pending = new Subject<MediaPage>();
    api.list.mockReturnValue(pending);
    await render(second.id);
    const closed = jest.fn();
    fixture.componentInstance.closed.subscribe(closed);
    action('Next image').click();
    await settle(fixture);
    await click('Close image viewer');
    expect(closed).toHaveBeenCalledTimes(1);
    pending.next(last);
    pending.complete();
    await settle(fixture);
    expect(host.querySelector('header h2')?.textContent).toBe('Colour study');
  });
  it('recovers a failed generated image through an explicit retry without using the original', async () => {
    await render();
    const image = host.querySelector('img');
    if (!image) throw new Error('Missing generated preview');
    image.dispatchEvent(new Event('error'));
    await settle(fixture);
    expect(host.querySelector('.image-problem')?.textContent).toContain(
      'This image could not be loaded.',
    );
    await click('Retry');
    const retry = host.querySelector('img');
    expect(retry).not.toBe(image);
    retry?.dispatchEvent(new Event('load'));
    await settle(fixture);
    expect(retry?.classList.contains('pending')).toBe(false);
    expect(host.querySelector('.image-problem')).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });
  it('keeps the actual dirty draft on cancelled navigation, ignores arrows in inputs and guards Escape', async () => {
    await render();
    await click('Show details');
    const input = await draft('Unsaved title');
    key('ArrowRight', input);
    await settle(fixture);
    expect(host.querySelector('header h2')?.textContent).toBe('Brand banner');
    await click('Next image');
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Unsaved changes');
    await click('Cancel');
    expect(input.value).toBe('Unsaved title');
    const closed = jest.fn();
    fixture.componentInstance.closed.subscribe(closed);
    key('Escape', input);
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Unsaved changes');
    await click('Cancel');
    expect(closed).not.toHaveBeenCalled();
    await click('Next image');
    await click('Discard changes');
    expect(host.querySelector('header h2')?.textContent).toBe('Colour study');
    expect(host.querySelector<HTMLInputElement>('bx-media-detail input')?.value).toBe(
      'Colour study',
    );
  });
  it('honors the embedded editor discard once when its own Back action closes the inspector', async () => {
    await render();
    await click('Show details');
    await draft('Discard this draft');
    await click('Hide details');
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Unsaved changes');
    await click('Discard changes');
    expect(host.querySelector('bx-media-detail')).toBeNull();
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(host.querySelector('header h2')?.textContent).toBe('Brand banner');
  });
  it('guards hiding the inspector and keeps its saved image loaded without a false loading flash', async () => {
    await render();
    const image = host.querySelector('img');
    image?.dispatchEvent(new Event('load'));
    await settle(fixture);
    expect(image?.classList.contains('pending')).toBe(false);
    expect(action('Show details').getAttribute('aria-expanded')).toBe('false');
    await click('Show details');
    expect(action('Hide details').getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelectorAll('bx-button.detail-toggle button')).toHaveLength(1);
    expect(host.querySelector('bx-media-detail .back')).toBeNull();
    const input = await draft('Saved title');
    await click('Hide details');
    await click('Cancel');
    expect(input.value).toBe('Saved title');
    const saved = { ...first, title: { en: 'Saved title' }, version: first.version + 1 };
    api.update.mockReturnValue(of(saved));
    api.get.mockReturnValue(of(saved));
    await click('Save');
    expect(api.update).toHaveBeenCalledWith(
      first.id,
      expect.objectContaining({ version: first.version, title: { en: 'Saved title' } }),
    );
    expect(host.querySelector('header h2')?.textContent).toBe('Saved title');
    expect(host.querySelector('img')?.classList.contains('pending')).toBe(false);
    expect(
      (
        fixture.debugElement.query(By.directive(MediaDetail)).componentInstance as MediaDetail
      ).canLeave(),
    ).toBe(true);
    expect(action('Hide details').closest('.header-actions')).not.toBeNull();
    await click('Hide details');
    expect(host.querySelector('bx-media-detail')).toBeNull();
  });
  it('retains a new metadata draft after save and reloads changed membership explicitly', async () => {
    await render();
    await click('Show details');
    await draft('Saved first');
    const saved = { ...first, title: { en: 'Saved first' }, version: 2 };
    api.update.mockReturnValue(of(saved));
    await click('Save');
    expect(api.get).not.toHaveBeenCalled();
    const input = await draft('New draft after save');
    expect(input.value).toBe('New draft after save');
    expect(action('Next image').disabled).toBe(true);
    api.list.mockReturnValue(of({ items: [second], total: 1, page: 1, pages: 1 }));
    await click('Retry');
    await click('Cancel');
    expect(input.value).toBe('New draft after save');
    await click('Retry');
    await click('Discard changes');
    expect(host.querySelector('header h2')?.textContent).toBe('Colour study');
    expect(host.querySelector<HTMLInputElement>('bx-media-detail input')?.value).toBe(
      'Colour study',
    );
  });
  it('keeps the current query and navigation usable when only previews or release status change', async () => {
    await render();
    await click('Show details');
    const detail = fixture.debugElement.query(By.directive(MediaDetail))
      .componentInstance as MediaDetail;
    const saved: MediaAsset = {
      ...first,
      version: first.version + 1,
      regeneration: { status: 'succeeded', attempts: 1, error: null },
      releaseCurrent: false,
      variants: first.variants.map(variant => ({ ...variant, url: `${variant.url}?new-profile` })),
    };
    api.list.mockReturnValue(of({ ...initial, items: [saved, second] }));
    detail.updated.emit(saved);
    await settle(fixture);
    expect(host.textContent).not.toContain('The media results have changed.');
    expect(host.querySelector('bx-error-state')).toBeNull();
    expect(action('Next image').disabled).toBe(false);
    expect(api.list.mock.calls).toEqual([[{ ...query, page: 1, containing: first.id }]]);
    await click('Next image');
    expect(host.querySelector('header h2')?.textContent).toBe('Colour study');
  });
  it.each([
    ['a release', { released: false }, { releaseCurrent: true }],
    ['a public name', { q: 'old-name' }, { publicName: 'new-name' }],
    ['an alt text', { q: 'old words' }, { alt: { en: 'New words' } }],
  ])('leaves it to the server whether the image still fits after %s', async (_, filter, saved) => {
    await render();
    const context = {
      assetId: first.id,
      query: { ...query, q: '', sort: 'date' as const, ...filter },
      page: initial,
    };
    fixture.componentRef.setInput('context', context);
    await settle(fixture);
    await click('Show details');
    api.list.mockReturnValue(of({ ...initial, items: [second] }));
    const detail = fixture.debugElement.query(By.directive(MediaDetail))
      .componentInstance as MediaDetail;
    // the look at a running conversion brings the same version again
    detail.updated.emit({ ...first });
    await settle(fixture);
    expect(api.list).not.toHaveBeenCalled();
    detail.updated.emit({ ...first, ...saved, version: first.version + 1 });
    await settle(fixture);
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.list).toHaveBeenCalledWith({ ...context.query, page: 1, containing: first.id });
    expect(host.querySelector('.stage bx-alert')?.textContent).toContain(
      'The results have changed.',
    );
  });
  it('follows an image that its new name has moved to another page of the results', async () => {
    await render();
    await click('Show details');
    const saved = { ...first, title: { en: 'Zebra' }, version: first.version + 1 };
    api.update.mockReturnValue(of(saved));
    // the page of before no longer holds it
    api.list.mockImplementation((asked: { readonly containing?: string }) =>
      of(
        asked.containing === first.id
          ? { items: [third, saved], total: 4, page: 2, pages: 2 }
          : { ...initial, items: [second] },
      ),
    );
    await draft('Zebra');
    await click('Save');
    expect(host.querySelector('.stage bx-alert')).toBeNull();
    expect(host.querySelector('header h2')?.textContent).toBe('Zebra');
    expect(host.querySelector('.viewer-footer')?.textContent).toContain('4 of 4');
    expect(action('Next image').disabled).toBe(true);
    await click('Previous image');
    expect(host.querySelector('header h2')?.textContent).toBe('Third image');
    api.list.mockReturnValue(of(initial));
    await click('Previous image');
    expect(api.list).toHaveBeenLastCalledWith({ ...query, page: 1 });
  });
  it('waits for one answer while a running conversion brings the same version again and again', async () => {
    await render();
    await click('Show details');
    const results = new Subject<MediaPage>();
    api.list.mockReturnValue(results);
    const detail = fixture.debugElement.query(By.directive(MediaDetail))
      .componentInstance as MediaDetail;
    const queued = { ...first, version: first.version + 1 };
    for (let look = 0; look < 4; look++) {
      detail.updated.emit({ ...queued });
      await settle(fixture);
    }
    expect(api.list).toHaveBeenCalledTimes(1);
    results.next({ ...initial, items: [queued, second] });
    results.complete();
    await settle(fixture);
    expect(host.querySelector('.stage bx-alert')).toBeNull();
    expect(action('Next image').disabled).toBe(false);
  });
  it.each([true, false])(
    'keeps a failure to read the results apart from changed results, and tries again (%s)',
    async fits => {
      await render();
      await click('Show details');
      const saved = { ...first, title: { en: 'Renamed' }, version: first.version + 1 };
      api.update.mockReturnValue(of(saved));
      api.list.mockReturnValue(throwError(() => new ApiError(503)));
      await draft('Renamed');
      await click('Save');
      const told = (): Element | null => host.querySelector('.stage bx-alert');
      expect(told()?.getAttribute('data-tone')).toBe('error');
      expect(told()?.textContent).not.toContain('The results have changed.');
      expect(action('Next image').disabled).toBe(true);
      const input = await draft('Typed meanwhile');
      api.list.mockReturnValue(of({ ...initial, items: fits ? [saved, second] : [second] }));
      await click('Retry');
      expect(input.value).toBe('Typed meanwhile');
      expect(host.querySelector('header h2')?.textContent).toBe('Renamed');
      expect(told()?.getAttribute('data-tone')).toBe(fits ? undefined : 'info');
      expect(action('Next image').disabled).toBe(!fits);
    },
  );
  it.each([true, false])(
    'says nothing after a save and a release while the image still fits the search, and else says it calmly (%s)',
    async fits => {
      await render();
      await click('Show details');
      const saved = { ...first, title: { en: 'Renamed' }, version: 2 };
      const results = new Subject<MediaPage>();
      api.update.mockReturnValue(of(saved));
      api.list.mockReturnValue(results);
      await draft('Renamed');
      await click('Save');
      expect(action('Next image').disabled).toBe(true);
      const input = await draft('Typed meanwhile');
      // The release follows at once and must not end the look at the results.
      const detail = fixture.debugElement.query(By.directive(MediaDetail))
        .componentInstance as MediaDetail;
      detail.updated.emit({ ...saved, version: 3, releaseCurrent: true });
      await settle(fixture);
      results.next({ ...initial, items: fits ? [second, { ...saved, version: 3 }] : [second] });
      results.complete();
      await settle(fixture);
      expect(input.value).toBe('Typed meanwhile');
      expect(host.querySelector('header h2')?.textContent).toBe('Renamed');
      const told = host.querySelector('.stage bx-alert');
      if (fits) {
        expect(told).toBeNull();
        expect(host.querySelector('.viewer-footer')?.textContent).toContain('2 of ');
        expect(action('Previous image').disabled).toBe(false);
        return;
      }
      expect(told?.getAttribute('data-tone')).toBe('info');
      expect(told?.textContent).toContain('The results have changed.');
      expect(told?.textContent).not.toContain('Error');
      expect(action('Next image').disabled).toBe(true);
    },
  );
  it('guards drafts typed while a neighboring page is loading and rechecks a cancelled result', async () => {
    const pending = new Subject<MediaPage>();
    api.list.mockReturnValue(pending);
    api.get.mockReturnValue(of(second));
    await render(second.id);
    await click('Show details');
    await click('Next image');
    const input = await draft('Typed after request');
    pending.next(last);
    pending.complete();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Unsaved changes');
    await click('Cancel');
    expect(input.value).toBe('Typed after request');
    expect(host.querySelector('header h2')?.textContent).toBe('Colour study');
    api.list.mockReturnValue(of(last));
    await click('Next image');
    await click('Discard changes');
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(host.querySelector('header h2')?.textContent).toBe('Third image');
  });
  it('guards drafts typed during a result reload', async () => {
    await render();
    await click('Show details');
    const saved = { ...first, title: { en: 'Saved title' }, version: 2 };
    api.update.mockReturnValue(of(saved));
    await draft('Saved title');
    await click('Save');
    const pending = new Subject<MediaPage>();
    api.list.mockReturnValue(pending);
    await click('Retry');
    const input = await draft('Typed during reload');
    pending.next(initial);
    pending.complete();
    await settle(fixture);
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Unsaved changes');
    await click('Cancel');
    expect(input.value).toBe('Typed during reload');
    expect(host.querySelector('header h2')?.textContent).toBe('Saved title');
  });
  it.each([true, false])(
    'protects a save while a page is pending (page resolves first: %s)',
    async pageFirst => {
      const pendingPage = new Subject<MediaPage>();
      const pendingSave = new Subject<MediaAsset>();
      api.list.mockReturnValue(pendingPage);
      api.update.mockReturnValue(pendingSave);
      await render(second.id);
      await click('Show details');
      await click('Next image');
      const input = await draft('Save during request');
      action('Save').click();
      await settle(fixture);
      if (pageFirst) {
        pendingPage.next(last);
        pendingPage.complete();
        await settle(fixture);
        expect(input.value).toBe('Save during request');
        expect(host.querySelector('header h2')?.textContent).toBe('Colour study');
      }
      pendingSave.next({ ...second, title: { en: 'Save during request' }, version: 2 });
      pendingSave.complete();
      await settle(fixture);
      if (!pageFirst) {
        pendingPage.next(last);
        pendingPage.complete();
        await settle(fixture);
      }
      expect(host.querySelector('header h2')?.textContent).toBe('Save during request');
      expect(host.querySelector('dialog[open]')).toBeNull();
    },
  );
  it('blocks close and image changes during a save and retains readonly permissions', async () => {
    const pending = new Subject<MediaAsset>();
    api.update.mockReturnValue(pending);
    await render();
    await click('Show details');
    await draft('Saving');
    action('Save').click();
    await settle(fixture);
    const closed = jest.fn();
    fixture.componentInstance.closed.subscribe(closed);
    await click('Close image viewer');
    await click('Next image');
    expect(closed).not.toHaveBeenCalled();
    expect(host.querySelector('header h2')?.textContent).toBe('Brand banner');
    pending.next({ ...first, title: { en: 'Saving' }, version: 2 });
    pending.complete();
    await settle(fixture);
    fixture.destroy();
    TestBed.resetTestingModule();
    await render(first.id, ['media.read']);
    await click('Show details');
    expect(host.querySelector<HTMLInputElement>('bx-media-detail input')?.disabled).toBe(true);
    expect(
      [...host.querySelectorAll('button')].map(button => button.textContent?.trim()),
    ).not.toContain('Save');
  });
  it('trashes from the inspector after one usage confirmation, retaining a cancelled dirty draft and focus', async () => {
    await render();
    await click('Show details');
    const input = await draft('Keep this draft');
    api.usages.mockReturnValue(
      of({
        items: [
          { id: 'post', label: 'Linked article', href: '/admin/blog/post', type: 'blog_post' },
        ],
        revision: 'b'.repeat(64),
      }),
    );
    await click('Move to trash');
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Linked article');
    await click('Cancel');
    expect(input.value).toBe('Keep this draft');
    expect(host.ownerDocument.activeElement).toBe(action('Move to trash'));
    expect(api.trash).not.toHaveBeenCalled();
    const closed = jest.fn();
    fixture.componentInstance.closed.subscribe(closed);
    api.trash.mockReturnValue(of({ id: first.id, version: first.version + 1, trashed: true }));
    await click('Move to trash');
    await click('Confirm');
    expect(api.trash).toHaveBeenCalledWith(first.id, {
      version: first.version,
      confirm: true,
      usageRevision: 'b'.repeat(64),
    });
    expect(api.remove).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

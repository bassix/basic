import { Component, input, model } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { type PageBlock } from '@basic/api';
import { BlockEditor } from '@basic/contexts/content/blocks';
import { AdminTranslationLoader } from '@basic/features/admin-language';
import { provideTransloco } from '@jsverse/transloco';

import { frame } from '../../../../../testing/dom';
import { settle } from '../../../../../testing/settle';
import { useLanguage } from '../../../../../testing/texts';
import { ContentBody } from '../content-body/content-body';
import { contentFingerprint, type WorkingContent } from '../editor-data';

import { PageContentSection } from './page-content-section';

@Component({ selector: 'bx-block-editor', template: '' })
class Blocks {
  public readonly blocks = model<readonly PageBlock[]>([]);
  public readonly types = input([]);
  public readonly locale = input('en');
  public readonly disabled = input(false);
  public readonly pages = input([]);
  public readonly permissions = input([]);
  public readonly userId = input('');
  public readonly errors = input({});
  public readonly showHint = input(true);
  public readonly showPreview = input(true);
  public readonly headingLevel = input(3);
  public readonly contentMode = input(false);
}

const ROW: WorkingContent = {
  key: 'gallery',
  contentId: 'gallery',
  version: 3,
  name: 'Reference gallery',
  type: 'section',
  blockTypes: ['gallery'],
  blocks: [],
  position: 0,
  mode: 'existing',
  baseline: contentFingerprint('Reference gallery', []),
  trashed: false,
  languages: [{ locale: 'de', state: 'published', unpublishedChanges: false }],
  usedOnCount: 2,
  usedOn: [
    { pageId: 'here', title: 'Home', type: 'page', path: '/de', publishedLanguages: ['de'] },
    {
      pageId: 'there',
      title: 'References',
      type: 'page',
      path: '/de/referenzen',
      publishedLanguages: ['de', 'en'],
    },
  ],
};

beforeEach(() => {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  TestBed.overrideComponent(ContentBody, {
    remove: { imports: [BlockEditor] },
    add: { imports: [Blocks] },
  });
});

async function render(open = false, row = ROW): Promise<ComponentFixture<PageContentSection>> {
  await useLanguage('en');
  const fixture = TestBed.createComponent(PageContentSection);
  for (const [key, value] of Object.entries({
    row,
    locale: 'de',
    types: [],
    permissions: ['page.write', 'content.write'],
    pageId: 'here',
    open,
    position: 1,
    count: 2,
  }))
    fixture.componentRef.setInput(key, value);
  await settle(fixture);
  return fixture;
}

it('keeps a closed section compact, with language state before usage, and no block editor', async () => {
  const fixture = await render(false, {
    ...ROW,
    blocks: null,
    blockTypes: ['text', 'gallery', 'text'],
  });
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('bx-block-editor')).toBeNull();
  expect(root.textContent).toContain('3 blocks: Text, Gallery, Text');
  expect(root.querySelector('.badges')?.textContent).toContain('Published');
  expect(root.querySelector('.badges')?.children[0]?.tagName).toBe('BX-BADGE');
  expect(root.querySelector('.badges')?.children[1]?.tagName).toBe('BX-CHIP');
  expect(root.querySelector('.badges')?.textContent).toContain('Used on 2 pages');
  expect(root.textContent).toContain('Also shown on: References');
  fixture.componentRef.setInput('row', {
    ...ROW,
    languages: [{ locale: 'de', state: 'published', unpublishedChanges: true }],
  });
  await settle(fixture);
  expect(root.querySelectorAll('.badges bx-badge')[1]?.textContent).toContain(
    'Unpublished changes',
  );
  expect(root.querySelectorAll('.badges bx-badge')[1]?.getAttribute('data-tone')).toBe('warning');
  expect([...(root.querySelector('.badges')?.children ?? [])].map(node => node.tagName)).toEqual([
    'BX-BADGE',
    'BX-BADGE',
    'BX-CHIP',
  ]);
  fixture.componentRef.setInput('locale', 'fr');
  await settle(fixture);
  expect(root.querySelector('bx-badge')?.textContent).toContain('Not started');
  expect(root.querySelector('.badges')?.textContent).not.toContain('Unpublished changes');
  fixture.componentRef.setInput('row', {
    ...ROW,
    mode: 'copy',
    languages: [{ locale: 'de', state: 'published', unpublishedChanges: true }],
  });
  fixture.componentRef.setInput('locale', 'de');
  await settle(fixture);
  expect(root.querySelector('bx-badge')?.textContent).toContain('Draft');
  expect(root.querySelector('bx-badge')?.textContent).not.toContain('Published');
  expect(root.querySelector('.badges')?.textContent).not.toContain('Unpublished changes');
  expect(root.querySelector('.badges')?.textContent).toContain('Used only on this page');
});

it('emits an immutable name edit and retains the sharing warning when the changed section closes', async () => {
  const fixture = await render(true);
  const emitted = jest.fn();
  fixture.componentInstance.changed.subscribe(emitted);
  const root = fixture.nativeElement as HTMLElement;
  const field = root.querySelector<HTMLInputElement>('bx-input input');
  if (!field) throw new Error('Missing content name');
  field.value = 'Local name';
  field.dispatchEvent(new Event('input'));
  await settle(fixture);
  expect(ROW.name).toBe('Reference gallery');
  expect(emitted).toHaveBeenCalledWith({ ...ROW, name: 'Local name' });
  fixture.componentRef.setInput('row', { ...ROW, name: 'Local name' });
  fixture.componentRef.setInput('open', false);
  await settle(fixture);
  expect(root.querySelector('bx-block-editor')).toBeNull();
  expect(root.querySelector('bx-alert')?.getAttribute('data-tone')).toBe('warning');
  expect(root.textContent).toContain('You changed this content.');
});

it('loads no editor while blocks are absent, then passes the selected language and v4 options', async () => {
  const fixture = await render(true, { ...ROW, blocks: null });
  expect((fixture.nativeElement as HTMLElement).querySelector('bx-skeleton')).not.toBeNull();
  expect(fixture.debugElement.query(By.directive(Blocks))).toBeNull();
  fixture.componentRef.setInput('row', ROW);
  await settle(fixture);
  const editor = fixture.debugElement.query(By.directive(Blocks)).componentInstance as Blocks;
  expect([
    editor.locale(),
    editor.headingLevel(),
    editor.showHint(),
    editor.showPreview(),
    editor.contentMode(),
  ]).toEqual(['de', 4, false, false, true]);
  fixture.componentRef.setInput('permissions', ['page.write']);
  await settle(fixture);
  expect(editor.disabled()).toBe(true);
});

it('emits local block changes without mutating the original and removes page controls for a post', async () => {
  const fixture = await render(true);
  const changed = jest.fn();
  fixture.componentInstance.changed.subscribe(changed);
  const block: PageBlock = {
    type: 'text',
    version: 1,
    shared: {},
    translations: { de: { text: 'Local draft' } },
    omittedIn: [],
  };
  const editor = fixture.debugElement.query(By.directive(Blocks)).componentInstance as Blocks;
  editor.blocks.set([block]);
  await settle(fixture);
  expect(changed).toHaveBeenCalledWith({ ...ROW, blocks: [block], blockTypes: ['text'] });
  expect(ROW.blocks).toEqual([]);
  fixture.componentRef.setInput('isPost', true);
  fixture.componentRef.setInput('open', false);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('.controls')).toBeNull();
  expect(root.querySelector('bx-block-editor')).not.toBeNull();
});

it('gives two section instances unique heading and disclosure targets', async () => {
  const first = await render(true);
  const second = await render(true);
  const roots = [first.nativeElement as HTMLElement, second.nativeElement as HTMLElement];
  const ids = roots.map(root => root.querySelector('h3')?.id);
  expect(new Set(ids).size).toBe(2);
  for (const root of roots) {
    expect(root.querySelector('section')?.getAttribute('aria-labelledby')).toBe(
      root.querySelector('h3')?.id,
    );
    expect(root.querySelector('bx-button button')?.getAttribute('aria-controls')).toBe(
      root.querySelector('.body')?.id,
    );
  }
});

it('focuses a content conflict in its section and emits a targeted reload', async () => {
  const fixture = await render(true);
  const root = fixture.nativeElement as HTMLElement;
  document.body.append(root);
  const reload = jest.fn();
  fixture.componentInstance.loadCurrent.subscribe(reload);
  fixture.componentRef.setInput('conflict', true);
  await settle(fixture);
  const notice = root.querySelector('.conflict');
  expect(document.activeElement).toBe(notice);
  expect(notice?.textContent).toContain('Someone else changed "Reference gallery"');
  notice?.querySelector<HTMLButtonElement>('button')?.click();
  expect(reload).toHaveBeenCalledTimes(1);
  root.remove();
});

it('limits the closed sharing summary to three titles and shows every page when opened', async () => {
  const row: WorkingContent = {
    ...ROW,
    usedOnCount: 5,
    usedOn: [
      ...ROW.usedOn,
      ...['Second', 'Third', 'Fourth'].map(title => ({
        pageId: title,
        title,
        type: 'page',
        path: '/example',
        publishedLanguages: [],
      })),
    ],
  };
  const fixture = await render(false, row);
  const root = fixture.nativeElement as HTMLElement;
  expect(root.textContent).toContain('Also shown on: References, Second, Third and 1 more');
  expect(root.textContent).not.toContain('Fourth');
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  await frame();
  fixture.detectChanges();
  expect(root.textContent).toContain('Fourth: not public');
});

it('keeps a trashed section closed even for a post and offers restore only with content.delete', async () => {
  const fixture = await render(true, { ...ROW, trashed: true });
  fixture.componentRef.setInput('isPost', true);
  fixture.componentRef.setInput('permissions', ['page.write', 'content.write', 'content.delete']);
  const restored = jest.fn();
  fixture.componentInstance.restoreRequested.subscribe(restored);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('bx-content-body')).toBeNull();
  expect(root.textContent).toContain('This content is in the trash and is not shown on the page.');
  expect(root.textContent).toContain('published again');
  root.querySelector<HTMLButtonElement>('bx-alert button')?.click();
  expect(restored).toHaveBeenCalledTimes(1);
  fixture.componentRef.setInput('permissions', ['page.write', 'content.write']);
  await settle(fixture);
  expect(root.querySelector('bx-alert button')).toBeNull();
});

it.each([0, 1, 2])(
  'counts this page when attaching a content already used on %i other pages',
  async count => {
    const fixture = await render(false, {
      ...ROW,
      usedOnCount: count,
      attached: true,
      usedOn: Array.from({ length: count }, (_, index) => ({
        ...ROW.usedOn[0],
        pageId: 'other-' + index,
        title: 'Other',
        type: 'page',
        path: '/other',
        publishedLanguages: [],
      })),
    });
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.badges bx-chip')?.textContent,
    ).toContain(count === 0 ? 'Used only on this page' : 'Used on ' + (count + 1) + ' pages');
  },
);

it('retains the full usage count of a loaded section when this page is outside the first three titles', async () => {
  const fixture = await render(false, {
    ...ROW,
    usedOnCount: 5,
    usedOn: ['one', 'two', 'three'].map(pageId => ({
      pageId,
      title: pageId,
      path: '/' + pageId,
      type: 'page',
      publishedLanguages: [],
    })),
  });
  expect(
    (fixture.nativeElement as HTMLElement).querySelector('.badges bx-chip')?.textContent,
  ).toContain('Used on 5 pages');
});

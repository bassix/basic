import { Component, computed, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import {
  ApiError,
  type BlockTypeSchema,
  BlockTypesApi,
  ContentAdministrationApi,
  type EditorContent,
  EditorPagesApi,
  type PageBlock,
  SiteApi,
} from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage } from '@basic/features/admin-language';
import { TranslocoService } from '@jsverse/transloco';
import { of, throwError } from 'rxjs';

import { PageLifecycle } from '../../../../../features/admin-layout/editorial-lifecycle/editorial-lifecycle';
import admin from '../../../../../i18n/en/admin.json';
import { polyfillDialog } from '../../../../../testing/dialog';
import { frame, plainText, settleAlerts } from '../../../../../testing/dom';
import { settle } from '../../../../../testing/settle';
import { languageTabs, onGermanSite } from '../../../../../testing/site-languages';
import { provideCoreTexts, useLanguage } from '../../../../../testing/texts';
import { ContentBody } from '../content-body/content-body';

import { AdminContentDetail } from './admin-content-detail';

@Component({
  selector: 'bx-content-body',
  template:
    '<input [value]="name()" [disabled]="disabled()" [attr.aria-invalid]="error() ? true : null" />',
})
class Body {
  public readonly name = input('');
  public readonly blocks = input<readonly PageBlock[]>([]);
  public readonly locale = input('en');
  public readonly types = input<readonly BlockTypeSchema[]>([]);
  public readonly disabled = input(false);
  public readonly headingLevel = input(2);
  public readonly permissions = input<readonly string[]>([]);
  public readonly userId = input('');
  public readonly error = input('');
  public readonly blockErrors = input({});
  public readonly nameChange = output<string>();
  public readonly blocksChange = output<readonly PageBlock[]>();
}
const CONTENT: EditorContent = {
  id: 'content',
  version: 3,
  name: 'Shared content',
  type: 'section',
  trashed: false,
  blocks: [
    { type: 'text', version: 1, shared: {}, translations: { en: { body: 'Body' } }, omittedIn: [] },
  ],
  blockTypes: ['text'],
  languages: [
    { locale: 'en', state: 'published', unpublishedChanges: true },
    { locale: 'de', state: 'draft', unpublishedChanges: false },
  ],
  usedOnCount: 1,
  usedOn: [
    {
      pageId: 'page',
      title: 'Private page',
      path: '/en/private',
      type: 'page',
      publishedLanguages: ['en'],
    },
  ],
};
async function render(
  permissions = ['content.read', 'content.write', 'content.delete', 'page.read'],
  content = CONTENT,
  creating = false,
  query: Record<string, string> = {},
) {
  polyfillDialog();
  const allowed = signal(permissions);
  const save = jest.fn().mockReturnValue(of({ id: content.id, version: 4 }));
  const read = jest.fn().mockReturnValue(of(content));
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            paramMap: convertToParamMap(creating ? {} : { id: 'content' }),
            queryParamMap: convertToParamMap({ list: 'status=trash&search=shared', ...query }),
            queryParams: {},
          },
        },
      },
      { provide: ContentAdministrationApi, useValue: { save } },
      { provide: EditorPagesApi, useValue: { content: read } },
      { provide: BlockTypesApi, useValue: { get: () => of({ types: [] }) } },
      { provide: SiteApi, useValue: { get: () => of({ locales: ['en', 'de'] }) } },
      { provide: AdminLanguage, useValue: { locale: signal('en') } },
      {
        provide: AdminSession,
        useValue: {
          can: (permission: string) => allowed().includes(permission),
          permissions: computed(() => new Set(allowed())),
          me: () => ({ id: 'editor' }),
          generation: signal(1),
        },
      },
    ],
  });
  TestBed.overrideComponent(AdminContentDetail, {
    remove: { imports: [ContentBody] },
    add: { imports: [Body] },
  });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(AdminContentDetail);
  await settle(fixture);
  await frame();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const body = (): Body => fixture.debugElement.query(By.directive(Body)).componentInstance as Body;
  return { fixture, root, body, save, read };
}
function button(root: ParentNode, label: string): HTMLButtonElement {
  const button = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    button => button.textContent?.trim() === label,
  );
  if (!button) throw new Error('Missing button ' + label);
  return button;
}
it('saves only the standalone content and replaces it through the detail read after the id/version answer', async () => {
  const { fixture, root, body, save, read } = await render();
  expect(root.querySelector('.badges')?.children[0]?.tagName).toBe('BX-BADGE');
  expect(root.querySelector('.badges')?.textContent).toContain('Unpublished changes');
  expect(root.querySelector('.inspector a')?.getAttribute('href')).toBe('/content/pages/page');
  expect(root.querySelector('a.back')?.getAttribute('href')).toContain('status=trash');
  body().nameChange.emit('Changed content');
  await settle(fixture);
  read.mockReturnValue(of({ ...CONTENT, name: 'Changed content', version: 4 }));
  button(root, 'Save').click();
  await settle(fixture);
  expect(save).toHaveBeenCalledWith('content', {
    version: 3,
    name: 'Changed content',
    blocks: CONTENT.blocks,
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(body().name()).toBe('Changed content');
  expect(root.textContent).toContain('No unsaved changes');
});
it('keeps the losing text on a conflict and reloads only after the explicit action', async () => {
  const { fixture, root, body, save, read } = await render();
  body().nameChange.emit('Local canary');
  save.mockReturnValue(throwError(() => new ApiError(409, { code: 'version_conflict' })));
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  expect(root.querySelector('[data-content-conflict]')?.textContent).toContain(
    'Nothing was saved.',
  );
  expect(body().name()).toBe('Local canary');
  expect(read).toHaveBeenCalledTimes(1);
  read.mockReturnValue(of({ ...CONTENT, version: 4, name: 'Server canary' }));
  button(root, 'Load current version').click();
  await settle(fixture);
  expect(body().name()).toBe('Server canary');
});
it('says only how long to wait after a rate limit', async () => {
  const { fixture, root, body, save } = await render();
  body().nameChange.emit('Local canary');
  save.mockReturnValue(throwError(() => new ApiError(429, { retryAfter: 125 })));
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  await settleAlerts(fixture);
  expect(Array.from(root.querySelectorAll('bx-alert .text'), plainText)).toEqual([
    'Please try again in 2 minutes, 5 seconds.',
  ]);
  expect(body().name()).toBe('Local canary');
});
it('selects the language of a block validation error and retains the working copy', async () => {
  const { fixture, root, body, save } = await render();
  body().nameChange.emit('Local canary');
  save.mockReturnValue(
    throwError(
      () =>
        new ApiError(422, {
          violations: [{ field: 'blocks.0.translations.de.body', code: 'required' }],
        }),
    ),
  );
  await settle(fixture);
  button(root, 'Save').click();
  await settle(fixture);
  expect(body().locale()).toBe('de');
  expect(body().name()).toBe('Local canary');
  expect(body().blockErrors()).toEqual({ '0.translations.de.body': 'required' });
});
it('makes the detail read-only and withholds page titles without their permissions', async () => {
  const { root, body } = await render(['content.read']);
  expect(body().disabled()).toBe(true);
  expect(root.querySelector('.inspector a')).toBeNull();
  expect(root.textContent).not.toContain('Private page');
  expect(root.querySelector('.save-bar .actions')?.textContent?.trim()).toBe('');
});
it('keeps both trash actions together at the end of the toolbar and disables the body', async () => {
  const { root, body } = await render(undefined, {
    ...CONTENT,
    trashed: true,
    usedOn: [],
    usedOnCount: 0,
  });
  expect(root.textContent).not.toContain(
    'It stays here until you add it to a page or move it to the trash.',
  );
  expect(root.querySelector('.inspector')?.textContent).toContain('On no page.');
  expect(body().disabled()).toBe(true);
  expect(root.textContent).toContain('This content is in the trash and cannot be edited.');
  expect(
    [...root.querySelectorAll('.save-bar .actions bx-button')].map(node =>
      node.textContent?.trim(),
    ),
  ).toEqual(['Restore', 'Delete permanently']);
});

it('creates a content on no page and reads its saved body before navigating to its detail', async () => {
  const { fixture, root, body, save, read } = await render(
    undefined,
    { ...CONTENT, usedOn: [], usedOnCount: 0 },
    true,
  );
  const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  expect(read).not.toHaveBeenCalled();
  body().nameChange.emit('New content');
  body().blocksChange.emit(CONTENT.blocks);
  await settle(fixture);
  read.mockReturnValue(of({ ...CONTENT, name: 'New content', usedOn: [], usedOnCount: 0 }));
  button(root, 'Save').click();
  await settle(fixture);
  expect(save).toHaveBeenCalledWith(null, {
    type: 'section',
    name: 'New content',
    blocks: CONTENT.blocks,
  });
  expect(read).toHaveBeenCalledWith('content', 'en');
  expect(navigate).toHaveBeenCalledWith(
    ['/content/blocks', 'content'],
    expect.objectContaining({ replaceUrl: true }),
  );
  expect(root.textContent).toContain('Used on 0 pages');
});

it('explains held placements in trash and focuses the detail status after restore', async () => {
  const { fixture, root, read } = await render(undefined, { ...CONTENT, trashed: true });
  document.body.append(root);
  expect(root.querySelector('.inspector')?.textContent).toContain(
    'These pages hold this content. It is not shown on them while it is in the trash.',
  );
  expect(root.querySelector('.inspector')?.textContent).not.toContain(
    admin.content.detail.sharedHint,
  );
  read.mockReturnValue(of(CONTENT));
  const lifecycle = fixture.debugElement.query(By.directive(PageLifecycle))
    .componentInstance as PageLifecycle;
  lifecycle.changed.emit('restore');
  await settle(fixture);
  await frame();
  fixture.detectChanges();
  expect(root.querySelector('.inspector')?.textContent).toContain(admin.content.detail.sharedHint);
  expect(document.activeElement).toBe(root.querySelector('.save-status'));
  root.remove();
});

it('keeps content on an unknown save outcome and uses the shared retry and reload actions', async () => {
  const { fixture, root, body, save, read } = await render();
  body().nameChange.emit('Unknown content draft');
  await settle(fixture);
  save.mockReturnValue(throwError(() => new ApiError(0, { code: 'mutation_timeout' })));
  button(root, 'Save').click();
  await settle(fixture);
  expect(body().name()).toBe('Unknown content draft');
  expect(body().disabled()).toBe(false);
  expect(root.textContent).toContain('Unsaved changes');
  expect(root.querySelector('bx-admin-save-recovery')?.textContent).toContain(
    'The save outcome is unknown.',
  );
  expect(root.querySelector('[data-content-error]')).toBeNull();
  expect(save).toHaveBeenCalledTimes(1);
  button(root, 'Retry save').click();
  await settle(fixture);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith(
    'content',
    expect.objectContaining({ name: 'Unknown content draft' }),
  );
  button(root, 'Reload saved details').click();
  await settle(fixture);
  expect(read).toHaveBeenCalledTimes(2);
  expect(body().name()).toBe(CONTENT.name);
  expect(root.querySelector('bx-admin-save-recovery')?.textContent?.trim()).toBe('');
});

it('opens the first language of the site or the one its address names in an English administration (issue 3053)', () =>
  onGermanSite(async () => {
    const { root } = await render();
    expect(languageTabs(root)).toEqual({ names: ['Deutsch', 'English'], open: 'Deutsch' });
    TestBed.resetTestingModule();
    const named = await render(undefined, undefined, false, { contentLocale: 'en' });
    expect(languageTabs(named.root).open).toBe('English');
  }));

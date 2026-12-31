import { HttpErrorResponse } from '@angular/common/http';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  ApiError,
  ContentPublicationApi,
  MediaAdminApi,
  PagePublicationApi,
  type PublicationCheck,
  type PublicationReference,
} from '@basic/api';
import { FAKE_MEDIA } from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, of, Subject, throwError } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../../../features/admin-layout/admin-save-recovery/admin-save-failure';
import { polyfillDialog } from '../../../../../testing/dialog';
import { frame } from '../../../../../testing/dom';
import { settle } from '../../../../../testing/settle';

import { PublishDialog } from './publish-dialog';

const asset = FAKE_MEDIA[0];
if (!asset) throw new Error('Missing media fixture');
const reference: PublicationReference = {
  id: asset.id,
  version: 4,
  state: 'releasable',
  asset,
  usedIn: [{ place: 'teaser' }, { place: 'text', locale: 'de' }, { place: 'text', locale: 'en' }],
};
const ready: PublicationCheck = {
  references: [reference],
  releasableBy: ['ROLE_ADMIN', 'ROLE_EDITORIAL'],
  limit: 200,
  truncated: false,
};
const mediaGet = jest.fn(() => of(asset));
const api = { publicationCheck: jest.fn(() => of(ready)) };
const pageApi = { publicationCheck: jest.fn(() => of(ready)) };
const submit = jest.fn<Promise<void>, Parameters<ReturnType<PublishDialog['submit']>>>();
let fixture: ComponentFixture<PublishDialog>;
let root: HTMLElement;
function button(name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(
    item => item.textContent?.trim() === name,
  );
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}
async function render(
  check: PublicationCheck | undefined = ready,
  permissions = ['media.read', 'media.update', 'media.publish'],
  pageMode = false,
  language = 'en',
): Promise<void> {
  TestBed.configureTestingModule({
    imports: [PublishDialog],
    providers: [
      { provide: ContentPublicationApi, useValue: api },
      ...(pageMode ? [{ provide: PagePublicationApi, useValue: pageApi }] : []),
      { provide: AdminSession, useValue: { me: () => null } },
      {
        provide: MediaAdminApi,
        useValue: { get: mediaGet, usages: () => of({ items: [], revision: 'a'.repeat(64) }) },
      },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  const text = TestBed.inject(TranslocoService);
  await firstValueFrom(text.load(language));
  text.setActiveLang(language);
  fixture = TestBed.createComponent(PublishDialog);
  fixture.componentRef.setInput('contentId', 'post');
  fixture.componentRef.setInput('title', 'A story');
  fixture.componentRef.setInput('permissions', permissions);
  fixture.componentRef.setInput('submit', submit);
  if (pageMode) {
    fixture.componentRef.setInput('entity', 'page');
    fixture.componentRef.setInput('locales', ['de', 'en']);
  }
  root = fixture.nativeElement as HTMLElement;
  await settle(fixture);
  await fixture.componentInstance.show(check);
  await settle(fixture);
}
beforeAll(polyfillDialog);
beforeEach(() => {
  api.publicationCheck.mockReset().mockReturnValue(of(ready));
  pageApi.publicationCheck.mockReset().mockReturnValue(of(ready));
  submit.mockReset().mockResolvedValue(undefined);
  mediaGet.mockReset().mockReturnValue(of(asset));
});

it('deduplicates uses into one named row and submits the inventory versions in one write', async () => {
  await render();
  const completed = jest.fn();
  fixture.componentInstance.completed.subscribe(completed);
  expect(root.querySelectorAll('li')).toHaveLength(1);
  expect(root.querySelector('li')?.textContent).toContain(
    'Teaser image · In the text: Deutsch, English',
  );
  expect(root.querySelector('li img')?.getAttribute('alt')).toBe('');
  button('Publish with 1 image').click();
  await settle(fixture);
  expect(submit).toHaveBeenCalledWith([{ id: reference.id, version: 4 }]);
  expect(completed).toHaveBeenCalledWith(1);
  expect(root.querySelector('dialog[open]')).toBeNull();
});

it('keeps Save recovery inside the image confirmation and completes the dialog after explicit retry', async () => {
  await render();
  const failure = TestBed.runInInjectionContext(() => new AdminSaveFailure());
  const pending = new Subject<void>();
  const completed = jest.fn();
  fixture.componentInstance.completed.subscribe(completed);
  fixture.componentRef.setInput('saveFailure', failure);
  fixture.componentRef.setInput('mode', 'save');
  submit.mockImplementationOnce(() =>
    firstValueFrom(
      adminMutation(pending, {
        failure,
        retry: () => fixture.componentInstance.confirm(),
      }),
    ),
  );
  await settle(fixture);
  button('Save with 1 image').click();
  await settle(fixture);
  pending.error(new ApiError(0, { code: 'mutation_timeout' }));
  await settle(fixture);
  expect(root.querySelector('dialog[open] bx-admin-save-recovery')?.textContent).toContain(
    'The save outcome is unknown.',
  );
  expect(root.querySelectorAll('dialog[open] bx-alert')).toHaveLength(1);
  expect(button('Save with 1 image').disabled).toBe(false);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(completed).not.toHaveBeenCalled();
  button('Retry save').click();
  await settle(fixture);
  expect(submit).toHaveBeenCalledTimes(2);
  expect(completed).toHaveBeenCalledWith(1);
  expect(root.querySelector('dialog[open]')).toBeNull();
});

it('shows the public file name of each image that this publication releases, and of no other row', async () => {
  const named = '00000000-0000-4000-8000-000000000201';
  const hidden = '00000000-0000-4000-8000-000000000202';
  await render({
    ...ready,
    references: [
      // The server's suggestion for an image nobody named yet.
      { ...reference, asset: { ...asset, publicName: null, publicNameSuggestion: 'summer-fete' } },
      // A name an editor wrote wins over the suggestion.
      {
        ...reference,
        id: named,
        asset: { ...asset, id: named, publicName: 'chosen', publicNameSuggestion: 'summer-fete' },
      },
      // Without media.read there are no details, so there is no name to show.
      { ...reference, id: hidden, asset: null },
      // A blocked row is not released by this dialog and promises no name.
      {
        ...reference,
        id: '00000000-0000-4000-8000-000000000203',
        state: 'alt_missing',
        asset: {
          ...asset,
          id: '00000000-0000-4000-8000-000000000203',
          publicNameSuggestion: 'not-yet',
        },
      },
    ],
  });
  const rows = [...root.querySelectorAll('li')].map(
    row => row.querySelector('.file-name')?.textContent?.trim() ?? null,
  );
  expect(rows).toEqual(['Public file name: summer-fete', 'Public file name: chosen', null, null]);
});

it('sends the name it showed for an image without one, and none where the image has a name', async () => {
  const named = '00000000-0000-4000-8000-000000000201';
  await render({
    ...ready,
    references: [
      { ...reference, asset: { ...asset, publicName: null, publicNameSuggestion: 'summer-fete' } },
      {
        ...reference,
        id: named,
        asset: { ...asset, id: named, publicName: 'chosen', publicNameSuggestion: 'summer-fete' },
      },
    ],
  });
  button('Publish with 2 images').click();
  await settle(fixture);
  // The server derives no name, at once or when a schedule runs: what is stored is what stood in the row.
  expect(submit).toHaveBeenCalledWith([
    { id: reference.id, version: 4, name: 'summer-fete' },
    { id: named, version: 4 },
  ]);
});

it('blocks missing alt text with a visible reason and opens the existing detail drawer', async () => {
  await render({ ...ready, references: [{ ...reference, state: 'alt_missing' }] });
  expect(button('Publish with 1 image').disabled).toBe(true);
  const reason = button('Publish with 1 image').getAttribute('aria-describedby');
  expect(root.querySelector(`[id="${reason}"]`)?.textContent).toContain('Nothing changes');
  button('Add alt text').click();
  await settle(fixture);
  expect(root.querySelector('bx-drawer dialog[open] bx-media-detail')).not.toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it('names the allowed roles without a release action when media.publish is absent', async () => {
  await render(ready, ['media.read']);
  expect(root.querySelector('bx-alert')?.textContent).toContain('Administration, Editorial');
  expect([...root.querySelectorAll('footer button')].map(item => item.textContent?.trim())).toEqual(
    ['Close'],
  );
  expect(submit).not.toHaveBeenCalled();
});

it('opens a failed check with retry, then recovers without losing the content context', async () => {
  api.publicationCheck.mockReturnValueOnce(throwError(() => new ApiError(500)));
  await render();
  await fixture.componentInstance.show();
  await settle(fixture);
  expect(root.querySelector('bx-error-state')?.textContent).toContain(
    'The images could not be checked',
  );
  button('Try again').click();
  await settle(fixture);
  expect(button('Publish with 1 image').disabled).toBe(false);
  expect(api.publicationCheck).toHaveBeenLastCalledWith('post', undefined);
});

it('refreshes a refused confirmation directly from the answer and focuses the first correction', async () => {
  submit.mockRejectedValueOnce(
    new HttpErrorResponse({
      status: 422,
      error: { references: [{ ...reference, state: 'alt_missing', version: 5 }] },
    }),
  );
  await render();
  document.body.append(root);
  button('Publish with 1 image').click();
  await settle(fixture);
  await frame();
  await settle(fixture);
  expect(root.textContent).toContain('The images changed while this dialog was open');
  expect(button('Publish with 1 image').disabled).toBe(true);
  expect(document.activeElement).toBe(button('Add alt text'));
  expect(api.publicationCheck).not.toHaveBeenCalled();
});

it('keeps the inventory and shows a generic refusal for malformed reference feedback', async () => {
  submit.mockRejectedValueOnce(
    new ApiError(422, { references: [{ ...reference, state: 'canary-private-diagnostic' }] }),
  );
  await render();
  button('Publish with 1 image').click();
  await settle(fixture);
  expect(root.querySelectorAll('li')).toHaveLength(1);
  expect(root.querySelector('bx-alert')?.textContent).toContain('Nothing was changed. Try again.');
  expect(root.textContent).not.toContain('canary-private-diagnostic');
  expect(root.textContent).not.toContain('The images changed while this dialog was open');
});

it('keeps the inventory and disables confirmation for the server rate limit', async () => {
  await render();
  submit.mockRejectedValueOnce(new ApiError(429, { retryAfter: 1 }));
  const timeout = jest.spyOn(globalThis, 'setTimeout');
  button('Publish with 1 image').click();
  await settle(fixture);
  await frame();
  await settle(fixture);
  expect(root.querySelector('bx-rate-limit-notice')?.textContent).toContain('Too many requests');
  expect(button('Publish with 1 image').disabled).toBe(true);
  const resume = timeout.mock.calls.find(call => call[1] === 1000)?.[0];
  if (typeof resume !== 'function') throw new Error('Missing retry timer');
  resume();
  await settle(fixture);
  expect(button('Publish with 1 image').disabled).toBe(false);
  timeout.mockRestore();
});

it('schedules the same versions while explaining that images remain unreleased until the date', async () => {
  await render();
  fixture.componentRef.setInput('mode', 'schedule');
  fixture.componentRef.setInput('date', '4 March 2099');
  await settle(fixture);
  expect(root.textContent).toContain('1 image stays unreleased until the scheduled publication.');
  expect(root.textContent).toContain(
    'The image will be released together with the content on 4 March 2099.',
  );
  button('Schedule with 1 image').click();
  await settle(fixture);
  expect(submit).toHaveBeenCalledWith([{ id: reference.id, version: 4 }]);
});

it('closes on a content conflict and gives it to the host without reporting success', async () => {
  await render();
  const conflict = jest.fn();
  fixture.componentInstance.conflicted.subscribe(conflict);
  const error = new ApiError(409, { code: 'version_conflict' });
  submit.mockRejectedValueOnce(error);
  button('Publish with 1 image').click();
  await settle(fixture);
  expect(conflict).toHaveBeenCalledWith(error);
  expect(root.querySelector('dialog[open]')).toBeNull();
});

it('blocks truncated inventories and never exposes a missing image id', async () => {
  await render({
    ...ready,
    truncated: true,
    references: [{ ...reference, state: 'missing', version: null, asset: null }],
  });
  expect(root.textContent).toContain('Deleted image');
  expect(root.querySelector('li bx-badge')?.textContent?.trim()).toBe('Deleted');
  expect(root.textContent).not.toContain(reference.id);
  expect(button('Publish with 1 image').disabled).toBe(true);
  expect(root.querySelector('a')?.getAttribute('rel')).toBe('noopener');
});

it('keeps dirty metadata in the drawer when its close confirmation is declined', async () => {
  await render({ ...ready, references: [{ ...reference, state: 'alt_missing' }] });
  document.body.append(root);
  button('Add alt text').click();
  await settle(fixture);
  const title = root.querySelector<HTMLInputElement>('bx-drawer bx-media-detail input');
  if (!title) throw new Error('Missing media title');
  title.value = 'Keep this metadata';
  title.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
  root
    .querySelector<HTMLDialogElement>('bx-drawer dialog')
    ?.dispatchEvent(new Event('cancel', { cancelable: true }));
  await settle(fixture);
  const cancel = [
    ...root.querySelectorAll<HTMLButtonElement>('bx-media-detail dialog[open] button'),
  ].find(item => item.textContent?.trim() === 'Cancel');
  if (!cancel) throw new Error('Missing metadata close confirmation');
  cancel.click();
  await settle(fixture);
  expect(root.querySelector('bx-drawer dialog[open]')).not.toBeNull();
  expect(title.value).toBe('Keep this metadata');
  expect(root.querySelector('bx-dialog > dialog[open]')).not.toBeNull();
});

it('returns focus to the trigger captured before an asynchronous check', async () => {
  await render();
  document.body.append(root);
  button('Cancel').click();
  await settle(fixture);
  const trigger = document.createElement('button');
  root.append(trigger);
  trigger.focus();
  await fixture.componentInstance.show();
  await settle(fixture);
  button('Cancel').click();
  await settle(fixture);
  expect(document.activeElement).toBe(trigger);
});

it.each([{ roles: [] }, { roles: ['PROJECT_PUBLISHER'] }, { roles: ['ROLE_PROJECT_PUBLISHER'] }])(
  'uses a complete fallback phrase for untranslated roles %j',
  async ({ roles }) => {
    await render({ ...ready, releasableBy: roles }, ['blog.publish']);
    expect(root.textContent).toContain('Images can be released by: an administrator.');
    expect(
      [...root.querySelectorAll('footer button')].map(item => item.textContent?.trim()),
    ).toEqual(['Close']);
    expect(submit).not.toHaveBeenCalled();
  },
);

it('announces one polite summary with every blocked image name and reason after checks and refused confirms', async () => {
  await render();
  const blocked = [
    { ...reference, state: 'alt_missing' as const, asset: { ...asset, title: { en: 'No alt' } } },
    {
      ...reference,
      id: '019a5ba0-0000-7000-8000-000000000099',
      state: 'not_ready' as const,
      asset: null,
    },
  ];
  api.publicationCheck.mockReturnValueOnce(of({ ...ready, references: blocked }));
  button('Check again').click();
  await settle(fixture);
  const summary = root.querySelector('p[role=status]');
  expect(summary?.textContent).toContain(
    '2 images need a fix: No alt: Add an alt text in at least one language.',
  );
  expect(summary?.textContent).toContain('Still being processed.');
  expect(root.querySelectorAll('li [role=alert]')).toHaveLength(0);
  expect(root.querySelectorAll('[role=alert]')).toHaveLength(1);
  expect(
    root.querySelector('bx-alert h3')?.textContent ?? root.querySelector('bx-alert')?.textContent,
  ).toContain('2 images need a fix');
  button('Check again').click();
  await settle(fixture);
  submit.mockRejectedValueOnce(new ApiError(422, { references: [blocked[0]] }));
  button('Publish with 1 image').click();
  await settle(fixture);
  expect(summary?.textContent).toBe(
    '1 image needs a fix: No alt: Add an alt text in at least one language.',
  );
});

it('keeps Escape, X and Cancel locked during a pending confirm and displays its later failure', async () => {
  let reject: (error: unknown) => void = () => undefined;
  submit.mockReturnValueOnce(
    new Promise<void>((_resolve, fail) => {
      reject = fail;
    }),
  );
  await render();
  button('Publish with 1 image').click();
  await settle(fixture);
  const dialog = root.querySelector<HTMLDialogElement>('bx-dialog > dialog');
  expect(button('Cancel').disabled).toBe(true);
  dialog?.dispatchEvent(new Event('cancel', { cancelable: true }));
  root.querySelector<HTMLButtonElement>('bx-dialog header button')?.click();
  await settle(fixture);
  expect(dialog?.open).toBe(true);
  reject(new ApiError(500));
  await settle(fixture);
  expect(dialog?.open).toBe(true);
  expect(root.textContent).toContain('Nothing was changed. Try again.');
  expect(button('Cancel').disabled).toBe(false);
});

it.each([true, false])(
  'rechecks unsaved references and takes only a stored alt text, never a title in its place (stored: %s)',
  async stored => {
    await render();
    fixture.componentRef.setInput('mode', 'save');
    await fixture.componentInstance.show(undefined, undefined, [
      { ...reference, state: 'alt_missing' },
    ]);
    await settle(fixture);
    expect(button('Save with 1 image').disabled).toBe(true);
    mediaGet.mockReturnValueOnce(
      of({
        ...asset,
        alt: stored ? { en: 'Fixed alt' } : {},
        title: { en: 'Only a title' },
        version: 9,
        releaseState: 'protected',
      }),
    );
    button('Check again').click();
    await settle(fixture);
    expect(mediaGet).toHaveBeenCalledWith(reference.id);
    expect(button('Save with 1 image').disabled).toBe(!stored);
    button('Save with 1 image').click();
    await settle(fixture);
    expect(submit.mock.calls).toEqual(stored ? [[[{ id: reference.id, version: 9 }]]] : []);
  },
);

it('keeps a trashed save reference missing after Check again and points back to the content', async () => {
  await render();
  fixture.componentRef.setInput('mode', 'save');
  await fixture.componentInstance.show(ready, undefined, [reference]);
  mediaGet.mockReturnValue(of({ ...asset, trashed: true, status: 'ready' }));
  button('Check again').click();
  await settle(fixture);
  expect(root.textContent).toContain('This file is in the trash.');
  expect(root.querySelector('li bx-badge')?.textContent?.trim()).toBe('In the trash');
  expect(root.textContent).toContain('The content cannot be saved');
  expect(button('Save with 1 image').disabled).toBe(true);
  expect(root.querySelector('bx-media-detail')).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it.each([1, 2, 5])('names %i live pages in the Polish single publication warning', async count => {
  await render(
    {
      ...ready,
      references: [],
      sharedContents: [
        {
          contentId: 'shared',
          name: 'Intro',
          pages: Array.from({ length: count }, (_, index) => ({
            pageId: String(index),
            title: 'Page ' + index,
            path: '/en/page-' + index,
            publishedLanguages: ['en'],
          })),
        },
      ],
    },
    [],
    true,
    'pl',
  );
  expect(root.querySelector('.shared-warning')?.textContent).toContain(
    'Spowoduje to również aktualizację ' +
      count +
      (count === 1 ? ' innej strony' : ' innych stron'),
  );
});

it('names page batch languages and shared usage once per content while counting distinct other pages', async () => {
  const shared: PublicationCheck = {
    ...ready,
    references: [],
    sharedContents: ['first', 'second'].map(contentId => ({
      contentId,
      name: '<img src=x onerror=privateCanary()> ' + contentId,
      pages: [
        {
          pageId: 'same-page',
          title: '<b>References</b>',
          path: '/en/references',
          publishedLanguages: ['en', 'de'],
        },
      ],
    })),
    blocked: [],
    checkRevisions: { en: 'a'.repeat(64), de: 'b'.repeat(64) },
  };
  await render(shared, [], true);
  const checked = jest.fn();
  fixture.componentInstance.checked.subscribe(checked);
  await fixture.componentInstance.show(shared);
  await settle(fixture);
  expect(root.querySelector('.body > p')?.textContent).toContain(
    '"A story" and its contents become public in Deutsch, English.',
  );
  const warning = root.querySelector('.shared-warning');
  expect(warning?.textContent).toContain('This also updates 1 other page');
  expect(warning?.querySelectorAll('.shared-page')).toHaveLength(2);
  expect(warning?.textContent).toContain(
    '"<b>References</b>", which is public in English, Deutsch.',
  );
  expect(warning?.textContent).toContain(
    'To change only this page, cancel and make a copy of the content.',
  );
  expect(warning?.querySelector('img, b, script')).toBeNull();
  expect(checked).toHaveBeenCalledWith(shared);
  expect(api.publicationCheck).not.toHaveBeenCalled();
  expect(pageApi.publicationCheck).not.toHaveBeenCalled();
  fixture.componentRef.setInput('locale', 'fr');
  await settle(fixture);
  expect(root.querySelector('.body > p')?.textContent).toContain(
    '"A story" and its contents become public in Français.',
  );
  fixture.componentRef.setInput('mode', 'schedule');
  await settle(fixture);
  expect(warning?.textContent).toContain(
    'Scheduled publication updates every page using the content at that time.',
  );
  expect(warning?.textContent).not.toContain('Its new version appears there as well.');
  fixture.componentRef.setInput('mode', 'publish');
  await settle(fixture);
  button('Publish').click();
  await settle(fixture);
  expect(submit).toHaveBeenCalledWith([]);
});

it('names content-block image uses separately from teaser-only languages on a page', async () => {
  await render(
    {
      ...ready,
      references: [
        {
          ...reference,
          usedIn: [
            { place: 'teaser', locale: 'en' },
            { place: 'block', locale: 'de' },
            { place: 'block', locale: 'de' },
          ],
        },
      ],
    },
    ['media.read', 'media.publish'],
    true,
  );
  const use = root.querySelector('li')?.textContent;
  expect(use).toContain('Teaser image · In content blocks: Deutsch');
  expect(use).not.toContain('In the text:');
  expect(use).not.toContain('In content blocks: Deutsch, English');
});

it('blocks page publication with finite reasons and emits the complete fresh page check after rechecking', async () => {
  const blocked: PublicationCheck = {
    ...ready,
    blocked: [{ code: 'needs_content' }],
    pageVersion: 4,
    contentVersions: [{ contentId: 'shared', version: 2 }],
    checkRevisions: { fr: 'a'.repeat(64) },
  };
  await render(blocked, ['media.read', 'media.publish'], true);
  fixture.componentRef.setInput('locale', 'fr');
  await settle(fixture);
  expect(button('Publish with 1 image').disabled).toBe(true);
  expect(root.textContent).toContain(
    'To publish Français, the page needs at least one content with text in this language.',
  );
  expect(root.textContent).not.toContain('publication date');
  button('Publish with 1 image').click();
  await settle(fixture);
  expect(submit).not.toHaveBeenCalled();
  const fresh: PublicationCheck = {
    ...blocked,
    blocked: [],
    checkRevisions: { fr: 'b'.repeat(64) },
  };
  pageApi.publicationCheck.mockReturnValueOnce(of(fresh));
  const checked = jest.fn();
  fixture.componentInstance.checked.subscribe(checked);
  button('Check again').click();
  await settle(fixture);
  expect(pageApi.publicationCheck).toHaveBeenLastCalledWith('post', 'fr');
  expect(api.publicationCheck).not.toHaveBeenCalled();
  expect(checked).toHaveBeenLastCalledWith(fresh);
  expect(button('Publish with 1 image').disabled).toBe(false);
  expect(root.querySelector('.body > .reason')).toBeNull();
  button('Publish with 1 image').click();
  await settle(fixture);
  expect(submit).toHaveBeenCalledWith([{ id: reference.id, version: 4 }]);
});

it.each([
  ['listing_full', 'This listing is full'],
  ['immutable', 'move it in Structure'],
] as const)('explains %s after publish', async (code, message) => {
  await render();
  submit.mockRejectedValueOnce(new ApiError(422, { violations: [{ field: 'listingId', code }] }));
  button('Publish with 1 image').click();
  await settle(fixture);
  expect(root.textContent).toContain(message);
});

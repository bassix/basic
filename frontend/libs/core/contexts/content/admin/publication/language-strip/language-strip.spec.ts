import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  type AdminLanguageState,
  type AdminLanguageStates,
  ApiError,
  ContentLanguagesApi,
  ContentPublicationApi,
  type LanguageStateChange,
  type PageLanguageStateChange,
  PagePublicationApi,
  type PublicationCheck,
} from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { type Observable, of, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../../testing/dialog';
import { settle } from '../../../../../testing/settle';
import { PublishDialog } from '../publish-dialog/publish-dialog';

import { LanguageStrip } from './language-strip';

function row(locale: Locale, patch: Partial<AdminLanguageState> = {}): AdminLanguageState {
  return {
    locale,
    state: 'draft',
    version: 1,
    hasTranslation: true,
    publishAt: null,
    publishedAt: null,
    unpublishedChanges: false,
    transitions: ['scheduled', 'published', 'not_planned'],
    ...patch,
  };
}
const journey: AdminLanguageStates = {
  languages: [
    row('en', {
      state: 'published',
      publishedAt: '2031-03-04T10:00:00Z',
      unpublishedChanges: true,
      transitions: ['draft', 'published'],
    }),
    row('de', { state: 'published', transitions: ['draft', 'published'] }),
    row('fr'),
    row('pl', { state: 'not_planned', hasTranslation: false, transitions: ['draft', 'absent'] }),
  ],
};
let permissions: readonly string[] = [];
const reference = {
  id: '00000000-0000-4000-8000-000000000101',
  version: 4,
  state: 'releasable' as const,
  asset: null,
  usedIn: [{ place: 'text' as const, locale: 'en' as const }],
};
const checkApi = {
  publicationCheck: jest.fn(
    (): Observable<PublicationCheck> =>
      of({
        references: [reference],
        releasableBy: ['ROLE_ADMIN'],
        limit: 200,
        truncated: false,
      }),
  ),
};
const api = {
  list: jest.fn((): Observable<AdminLanguageStates> => of(journey)),
  change: jest.fn(
    (_id: string, _locale: Locale, _change: LanguageStateChange): Observable<AdminLanguageStates> =>
      of(journey),
  ),
};

const pageCheck: PublicationCheck = {
  references: [],
  releasableBy: [],
  limit: 200,
  truncated: false,
  pageVersion: 3,
  contentVersions: [{ contentId: 'shared', version: 2 }],
  checkRevisions: { en: 'a'.repeat(64), de: 'b'.repeat(64), fr: 'c'.repeat(64) },
  sharedContents: [
    {
      contentId: 'shared',
      name: 'Shared text',
      pages: [
        {
          pageId: 'other',
          title: 'Other page',
          path: '/en/other',
          publishedLanguages: ['en', 'de'],
        },
      ],
    },
  ],
  blocked: [],
};
const pageApi = {
  list: jest.fn(() => of(journey)),
  publicationCheck: jest.fn((_id: string, _locale?: Locale) => of(pageCheck)),
  change: jest.fn((_id: string, _locale: Locale, _change: PageLanguageStateChange) => of(journey)),
};

async function open(
  disabled = false,
  pageMode = false,
): Promise<{
  root: HTMLElement;
  fixture: ReturnType<typeof TestBed.createComponent<LanguageStrip>>;
}> {
  TestBed.configureTestingModule({
    imports: [LanguageStrip],
    providers: [
      { provide: ContentLanguagesApi, useValue: api },
      { provide: ContentPublicationApi, useValue: checkApi },
      { provide: PagePublicationApi, useValue: pageApi },
      {
        provide: AdminSession,
        useValue: {
          can: (action: string) => permissions.includes(action),
          me: () => ({ permissions }),
        },
      },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).follow('en');
  const fixture = TestBed.createComponent(LanguageStrip);
  fixture.componentRef.setInput('contentId', 'c');
  fixture.componentRef.setInput('disabled', disabled);
  if (pageMode) {
    fixture.componentRef.setInput('entity', 'page');
    fixture.componentRef.setInput('pageTitle', 'Home');
    fixture.componentRef.setInput('pageVersion', 3);
    fixture.componentRef.setInput('pageContents', [{ contentId: 'shared', version: 2 }]);
    fixture.componentRef.setInput('initialStates', journey.languages);
  }
  await settle(fixture);
  return { root: fixture.nativeElement as HTMLElement, fixture };
}
function button(root: HTMLElement, language: string, name: string): HTMLButtonElement {
  const item = Array.from(root.querySelectorAll('li')).find(li =>
    li.querySelector('.language')?.textContent?.includes(language),
  );
  const found = Array.from(item?.querySelectorAll('button') ?? []).find(b =>
    b.textContent?.includes(name),
  );
  if (found === undefined) throw new Error(`No ${name} button for ${language}`);
  return found;
}

beforeEach(() => {
  polyfillDialog();
  permissions = ['blog.write', 'content.publish', 'content.language.manage'];
  api.list.mockClear();
  api.change.mockClear();
  pageApi.list.mockReset().mockReturnValue(of(journey));
  pageApi.publicationCheck.mockReset().mockReturnValue(of(pageCheck));
  pageApi.change.mockReset().mockReturnValue(of(journey));
});

it('shows every language with its state as text and the unpublished changes of a published one', async () => {
  const { root } = await open();
  const rows = Array.from(root.querySelectorAll('li')).map(li => li.textContent ?? '');
  expect(
    Array.from(root.querySelectorAll('.language')).map(item => item.textContent?.trim()),
  ).toEqual(['English', 'Deutsch', 'Français', 'Polski']);
  expect(root.querySelector('li[data-state="published"] bx-badge')?.textContent?.trim()).toBe(
    'Published',
  );
  expect(root.querySelector('li[data-state="not_planned"] bx-badge')?.textContent?.trim()).toBe(
    'Not planned',
  );
  expect(rows[0]).toContain('Unpublished changes');
  expect(root.querySelector('li bx-badge[tone="warning"]')?.textContent?.trim()).toBe(
    'Unpublished changes',
  );
  expect(root.querySelector('li span.detail')?.textContent).not.toContain('Unpublished changes');
  expect(rows[1]).not.toContain('Unpublished changes');
  expect(root.querySelectorAll('ul button').length).toBe(2 + 2 + 3 + 2);
});

it('sends a plain publish with the version the strip saw and shows the answer', async () => {
  api.change.mockReturnValueOnce(
    of({
      languages: [
        row('fr', { state: 'published', version: 2, transitions: ['draft', 'published'] }),
      ],
    }),
  );
  const { root, fixture } = await open();
  const changed = jest.fn();
  fixture.componentInstance.changed.subscribe(changed);
  button(root, 'Français', 'Publish').click();
  await settle(fixture);
  expect(api.change).toHaveBeenCalledWith('c', 'fr', { to: 'published', version: 1 });
  expect(changed).toHaveBeenCalledTimes(1);
  expect(root.querySelectorAll('li').length).toBe(1);
  expect(root.querySelector('bx-badge')?.textContent?.trim()).toBe('Published');
});

it('asks before it publishes while blocks start later, names them, and sends only after the confirmation', async () => {
  api.change.mockReturnValueOnce(
    of({ languages: [row('fr', { state: 'published', version: 2, transitions: ['draft'] })] }),
  );
  const { root, fixture } = await open();
  fixture.componentRef.setInput('notice', {
    key: 'admin.blocks.laterOne',
    params: { block: 'Text', time: '24 December 2026' },
  });
  await settle(fixture);
  button(root, 'Français', 'Publish').click();
  await settle(fixture);
  const dialog = root.querySelector('dialog');
  expect(dialog?.textContent).toContain('Publish Français?');
  expect(dialog?.textContent).toContain('The website shows block "Text" from 24 December 2026.');
  expect(api.change).not.toHaveBeenCalled();
  const confirm = Array.from(dialog?.querySelectorAll('button') ?? []).find(b =>
    b.textContent?.includes('Confirm'),
  );
  confirm?.click();
  await settle(fixture);
  expect(api.change).toHaveBeenCalledWith('c', 'fr', { to: 'published', version: 1 });
});

it('asks before it unpublishes and sends nothing when the question is declined', async () => {
  const { root, fixture } = await open();
  button(root, 'English', 'Unpublish').click();
  await settle(fixture);
  const dialog = root.querySelector('dialog');
  expect(dialog?.textContent).toContain('English goes back to draft');
  expect(api.change).not.toHaveBeenCalled();
  const decline = Array.from(dialog?.querySelectorAll('button') ?? []).find(b =>
    b.textContent?.includes('Cancel'),
  );
  decline?.click();
  await settle(fixture);
  expect(api.change).not.toHaveBeenCalled();
});

it('disables an action it may not take and says why instead of hiding it', async () => {
  permissions = ['blog.write'];
  const { root } = await open();
  const publish = button(root, 'Français', 'Publish');
  expect(publish.disabled).toBe(true);
  expect(publish.closest('bx-button')?.getAttribute('title')).toBe(
    'You may not publish or schedule languages.',
  );
  expect(
    button(root, 'Français', 'Mark not planned').closest('bx-button')?.getAttribute('title'),
  ).toBe('You may not decide that a language is not planned.');
  expect(
    button(root, 'Polski', 'Plan this language').closest('bx-button')?.getAttribute('title'),
  ).toBe('Add the text of this language first.');
});

it('is read only while the editor holds unsaved changes', async () => {
  const { root } = await open(true);
  expect(root.textContent).toContain('Save your changes first');
  expect(
    Array.from(root.querySelectorAll('ul button')).every(b => (b as HTMLButtonElement).disabled),
  ).toBe(true);
});

it('names a refused or conflicting change and reads the states again', async () => {
  api.change.mockReturnValueOnce(throwError(() => new ApiError(409)));
  const { root, fixture } = await open();
  api.list.mockClear();
  button(root, 'Français', 'Publish').click();
  await settle(fixture);
  expect(root.querySelector('[role="alert"]')?.textContent).toContain(
    'Someone changed this language meanwhile',
  );
  expect(api.list).toHaveBeenCalledTimes(1);
});

it('opens the shared dialog only for a publish refusal naming images and retries with their versions', async () => {
  permissions = [...permissions, 'media.publish'];
  api.change.mockReturnValueOnce(throwError(() => new ApiError(422, { references: [reference] })));
  const { root, fixture } = await open();
  button(root, 'English', 'Publish changes').click();
  await settle(fixture);
  expect(checkApi.publicationCheck).toHaveBeenLastCalledWith('c', 'en');
  expect(root.querySelector('bx-publish-dialog dialog[open] h2')?.textContent).toBe(
    'Publish English?',
  );
  const confirm = [
    ...root.querySelectorAll<HTMLButtonElement>('bx-publish-dialog dialog[open] button'),
  ].find(item => item.textContent?.trim() === 'Publish with 1 image');
  if (!confirm) throw new Error('Missing reference confirmation');
  confirm.click();
  await settle(fixture);
  expect(api.change).toHaveBeenLastCalledWith('c', 'en', {
    to: 'published',
    version: 1,
    releaseMedia: [{ id: reference.id, version: 4 }],
  });
  expect(root.querySelector('bx-publish-dialog dialog[open]')).toBeNull();
});

it('shows a failed scheduled publication on its language row without exposing the failure code', async () => {
  api.list.mockReturnValueOnce(of({ languages: [row('en', { publishFailure: 'alt_missing' })] }));
  const { root } = await open();
  expect(root.querySelector('li bx-alert')?.textContent).toContain(
    'Scheduled publication failed: Add an alt text in at least one language. The content stays a draft.',
  );
  expect(root.textContent).not.toContain('alt_missing');
});

it('says on its row that a planned language never came, and who can see why (issue 3055)', async () => {
  const planned = { state: 'scheduled', publishAt: '2031-03-04T09:00:00Z' } as const;
  api.list.mockReturnValueOnce(
    of({ languages: [row('en', { ...planned, overdue: true }), row('fr', planned)] }),
  );
  const { root } = await open();
  const alerts = [...root.querySelectorAll('li bx-alert')];
  expect(alerts).toHaveLength(1);
  expect(alerts[0]?.closest('li')?.textContent).toContain('English');
  expect(alerts[0]?.textContent).toMatch(/should have been published on .*2031.*system status/s);
});

it('keeps the later-block notice in the shared dialog after a language publish needs image release', async () => {
  permissions = [...permissions, 'media.publish'];
  api.change.mockReturnValueOnce(throwError(() => new ApiError(422, { references: [reference] })));
  const { root, fixture } = await open();
  fixture.componentRef.setInput('notice', {
    key: 'admin.blocks.laterOne',
    params: { block: 'Text', time: '24 December 2026' },
  });
  await settle(fixture);
  button(root, 'Français', 'Publish').click();
  await settle(fixture);
  const confirm = [...root.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(
    item => item.textContent?.trim() === 'Confirm',
  );
  if (!confirm) throw new Error('Missing language publication confirmation');
  confirm.click();
  await settle(fixture);
  expect(root.querySelector('bx-publish-dialog dialog[open] .body')?.textContent).toContain(
    'The website shows block "Text" from 24 December 2026.',
  );
  expect(api.change).toHaveBeenCalledTimes(1);
  expect(api.change).toHaveBeenCalledWith('c', 'fr', { to: 'published', version: 1 });
});

it.each([true, false])(
  'confirms later blocks once for the whole toolbar batch (confirm: %s)',
  async confirmed => {
    const { root, fixture } = await open();
    fixture.componentRef.setInput('notice', {
      key: 'admin.blocks.laterOne',
      params: { block: 'Text', time: '24 December 2026' },
    });
    await settle(fixture);
    const pending = [
      row('en', { state: 'published', unpublishedChanges: true }),
      row('de', { state: 'published', unpublishedChanges: true }),
    ];
    const result = fixture.componentInstance.publishPending(pending, null);
    await settle(fixture);
    const dialog = root.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('Publish English, Deutsch?');
    expect(dialog?.textContent).toContain('The website shows block "Text" from 24 December 2026.');
    expect(api.change).not.toHaveBeenCalled();
    const action = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
      item => item.textContent?.trim() === (confirmed ? 'Confirm' : 'Cancel'),
    );
    action?.click();
    await settle(fixture);
    expect((await result).published).toEqual(confirmed ? ['en', 'de'] : []);
    expect(api.change.mock.calls.map(call => call[1])).toEqual(confirmed ? ['en', 'de'] : []);
    expect(root.querySelector('dialog[open]')).toBeNull();
  },
);

it.each([true, false])(
  'awaits the existing image dialog before finishing a toolbar batch (confirm: %s)',
  async confirmed => {
    permissions = [...permissions, 'media.publish'];
    api.change.mockReturnValueOnce(
      throwError(() => new ApiError(422, { references: [reference] })),
    );
    const { root, fixture } = await open();
    const pending = [row('en', { state: 'published', unpublishedChanges: true })];
    if (confirmed)
      api.change.mockReturnValueOnce(
        of({ languages: [row('en', { state: 'published', version: 2 })] }),
      );
    const result = fixture.componentInstance.publishPending(pending, null);
    const completed = jest.fn();
    void result.then(completed);
    await settle(fixture);
    expect(completed).not.toHaveBeenCalled();
    const dialog = root.querySelector('bx-publish-dialog dialog[open]');
    expect(dialog?.textContent).toContain('Publish English?');
    const action = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
      item => item.textContent?.trim() === (confirmed ? 'Publish with 1 image' : 'Cancel'),
    );
    action?.click();
    await settle(fixture);
    expect((await result).published).toEqual(confirmed ? ['en'] : []);
    expect((await result).failed).toEqual([]);
    expect(api.change).toHaveBeenCalledTimes(confirmed ? 2 : 1);
    expect((await result).states[0]?.unpublishedChanges).toBe(!confirmed);
  },
);

it('guards read-only trash language actions and toolbar batches with full permissions', async () => {
  const { root, fixture } = await open();
  fixture.componentRef.setInput('readonly', true);
  await settle(fixture);
  expect(root.textContent).toContain('This content is in the trash and cannot be edited.');
  expect(
    Array.from(root.querySelectorAll<HTMLButtonElement>('ul button')).every(item => item.disabled),
  ).toBe(true);
  expect(root.textContent).not.toContain('Save your changes first');
  checkApi.publicationCheck.mockClear();
  const editor = fixture.componentInstance as unknown as {
    choose: (state: AdminLanguageState, to: 'published') => void;
    publishWithImages: (media: readonly never[]) => Promise<void>;
  };
  editor.choose(row('fr'), 'published');
  await editor.publishWithImages([]);
  const result = await fixture.componentInstance.publishPending(
    [row('en', { state: 'published', unpublishedChanges: true })],
    null,
  );
  expect(result.published).toEqual([]);
  expect(api.change).not.toHaveBeenCalled();
  expect(checkApi.publicationCheck).not.toHaveBeenCalled();
  expect(root.querySelector('dialog[open]')).toBeNull();
});

it('uses page grants, checks the saved draft and confirms the named page before one language is published', async () => {
  permissions = ['page.write', 'page.publish', 'page.language.manage'];
  const { root, fixture } = await open(false, true);
  fixture.componentRef.setInput(
    'initialStates',
    journey.languages.map(item =>
      item.locale === 'fr' ? { ...item, blocked: [{ code: 'needs_content' }] } : item,
    ),
  );
  await settle(fixture);
  expect(button(root, 'Français', 'Publish').disabled).toBe(true);
  expect(root.textContent).toContain(
    'To publish Français, the page needs at least one content with text in this language.',
  );
  fixture.componentRef.setInput('initialStates', journey.languages);
  await settle(fixture);
  button(root, 'Français', 'Publish').click();
  await settle(fixture);
  let dialog = root.querySelector('bx-publish-dialog dialog[open]');
  expect(dialog?.textContent).toContain('"Home" and its contents become public in Français.');
  expect(dialog?.textContent).toContain('Other page');
  expect(pageApi.change).not.toHaveBeenCalled();
  const cancel = [...(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    node => node.textContent?.trim() === 'Cancel',
  );
  if (!cancel) throw new Error('Missing page publication Cancel');
  cancel.click();
  await settle(fixture);
  expect(pageApi.change).not.toHaveBeenCalled();
  button(root, 'Français', 'Publish').click();
  await settle(fixture);
  dialog = root.querySelector('bx-publish-dialog dialog[open]');
  const publish = [...(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    node => node.textContent?.trim() === 'Publish',
  );
  if (!publish) throw new Error('Missing page publication action');
  publish.click();
  await settle(fixture);
  expect(pageApi.change).toHaveBeenCalledWith('c', 'fr', {
    to: 'published',
    version: 1,
    checkRevision: 'c'.repeat(64),
  });
  expect(api.change).not.toHaveBeenCalled();
  expect(api.list).not.toHaveBeenCalled();
});

it('rejects a publication check for a draft the page never loaded, without a state write', async () => {
  permissions = ['page.write', 'page.publish'];
  pageApi.publicationCheck.mockReturnValueOnce(
    of({ ...pageCheck, contentVersions: [{ contentId: 'shared', version: 3 }] }),
  );
  const { root, fixture } = await open(false, true);
  const stale = jest.fn();
  fixture.componentInstance.stale.subscribe(stale);
  button(root, 'Français', 'Publish').click();
  await settle(fixture);
  expect(stale).toHaveBeenCalledTimes(1);
  expect(pageApi.change).not.toHaveBeenCalled();
  expect(root.querySelector('dialog[open]')).toBeNull();
});

it('confirms a page batch once, binds each language and releases a shared image only once', async () => {
  permissions = ['page.write', 'page.publish', 'media.publish'];
  const sharedImage = {
    ...reference,
    id: '00000000-0000-4000-8000-000000000103',
    usedIn: [
      { place: 'block' as const, locale: 'en' as const },
      { place: 'block' as const, locale: 'de' as const },
    ],
  };
  const germanImage = {
    ...reference,
    id: '00000000-0000-4000-8000-000000000102',
    usedIn: [{ place: 'block' as const, locale: 'de' as const }],
  };
  pageApi.publicationCheck.mockReturnValueOnce(
    of({ ...pageCheck, references: [reference, germanImage, sharedImage] }),
  );
  let server = journey;
  pageApi.change.mockImplementation((_id, locale, change) => {
    server = {
      languages: server.languages.map(item =>
        item.locale === locale
          ? { ...item, version: item.version + 1, state: change.to, unpublishedChanges: false }
          : item,
      ),
    };
    return of(server);
  });
  const { root, fixture } = await open(false, true);
  const outcome = fixture.componentInstance.publishPending(journey.languages, null);
  await settle(fixture);
  const dialog = root.querySelector('bx-publish-dialog dialog[open]');
  expect(dialog?.textContent).toContain(
    '"Home" and its contents become public in English, Deutsch.',
  );
  const publish = [...(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(node =>
    node.textContent?.includes('Publish'),
  );
  if (!publish) throw new Error('Missing batch publication action');
  publish.click();
  await settle(fixture);
  await expect(outcome).resolves.toMatchObject({ published: ['en', 'de'], failed: [] });
  expect(pageApi.change.mock.calls.map(([id, locale, change]) => [id, locale, change])).toEqual([
    [
      'c',
      'en',
      {
        to: 'published',
        version: 1,
        checkRevision: 'a'.repeat(64),
        releaseMedia: [
          { id: reference.id, version: 4 },
          { id: sharedImage.id, version: 4 },
        ],
      },
    ],
    [
      'c',
      'de',
      {
        to: 'published',
        version: 1,
        checkRevision: 'b'.repeat(64),
        releaseMedia: [{ id: germanImage.id, version: 4 }],
      },
    ],
  ]);
});

it('publishes a clear page batch directly and permits a later independent publication', async () => {
  permissions = ['page.write', 'page.publish'];
  pageApi.publicationCheck.mockReturnValueOnce(of({ ...pageCheck, sharedContents: [] }));
  const { root, fixture } = await open(false, true);
  await expect(
    fixture.componentInstance.publishPending(journey.languages, null),
  ).resolves.toMatchObject({
    published: ['en', 'de'],
    failed: [],
  });
  await settle(fixture);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(pageApi.change.mock.calls.map(([, locale]) => locale)).toEqual(['en', 'de']);
  button(root, 'Français', 'Publish').click();
  await settle(fixture);
  expect(pageApi.publicationCheck).toHaveBeenLastCalledWith('c', 'fr');
  expect(root.querySelector('bx-publish-dialog dialog[open]')?.textContent).toContain(
    '"Home" and its contents become public in Français.',
  );
  expect(pageApi.change).toHaveBeenCalledTimes(2);
});

function confirmation(root: HTMLElement, label: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>('dialog[open] footer button')].find(
    item => item.textContent?.trim() === label,
  );
  if (!found) throw new Error('Missing confirmation action: ' + label);
  return found;
}

it('keeps a past schedule at its field with a precise error and no publication requests', async () => {
  permissions = ['page.write', 'page.publish', 'page.language.manage'];
  const { root, fixture } = await open(false, true);
  document.body.append(root);
  button(root, 'Français', 'Schedule').click();
  await settle(fixture);
  const time = root.querySelector<HTMLInputElement>('dialog[open] input[type=datetime-local]');
  if (!time) throw new Error('Missing schedule field');
  time.value = '2001-01-01T12:00';
  time.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
  confirmation(root, 'Confirm').click();
  await settle(fixture);
  expect(root.querySelector('dialog[open] bx-form-field .error')?.textContent).toContain(
    'The publication time is in the past. Choose a date and time in the future.',
  );
  expect(time.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(time);
  expect(time.value).toBe('2001-01-01T12:00');
  expect(pageApi.publicationCheck).not.toHaveBeenCalled();
  expect(pageApi.change).not.toHaveBeenCalled();
  time.value = '2099-06-15T12:00';
  time.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
  expect(root.querySelector('dialog[open] bx-form-field .error')).toBeNull();
  confirmation(root, 'Confirm').click();
  await settle(fixture);
  expect(pageApi.publicationCheck).toHaveBeenCalledWith('c', 'fr');
  expect(root.querySelector('bx-publish-dialog dialog[open]')).not.toBeNull();
  confirmation(root, 'Cancel').click();
  await settle(fixture);
  root.remove();
});

it('returns an elapsed page schedule from the publish dialog to the same date field without retrying', async () => {
  permissions = ['page.write', 'page.publish', 'page.language.manage'];
  pageApi.change.mockReturnValueOnce(
    throwError(
      () =>
        new ApiError(422, {
          violations: [{ field: 'publishAt', code: 'not_in_future' }],
        }),
    ),
  );
  const { root, fixture } = await open(false, true);
  document.body.append(root);
  button(root, 'Français', 'Schedule').click();
  await settle(fixture);
  const time = root.querySelector<HTMLInputElement>('dialog[open] input[type=datetime-local]');
  if (!time) throw new Error('Missing schedule field');
  time.value = '2099-06-15T12:00';
  time.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
  confirmation(root, 'Confirm').click();
  await settle(fixture);
  expect(root.querySelector('bx-publish-dialog dialog[open]')).not.toBeNull();
  const publisher = fixture.debugElement.query(By.directive(PublishDialog))
    .componentInstance as PublishDialog;
  const invalid = jest.fn();
  publisher.invalidSchedule.subscribe(invalid);
  const closed = new Promise<void>(resolve => publisher.closed.subscribe(() => resolve()));
  confirmation(root, 'Schedule').click();
  await settle(fixture);
  await closed;
  await settle(fixture);
  expect(root.querySelector('bx-publish-dialog dialog[open]')).toBeNull();
  expect(invalid).toHaveBeenCalledTimes(1);
  const restored = root.querySelector<HTMLInputElement>('dialog[open] input[type=datetime-local]');
  expect(restored?.value).toBe('2099-06-15T12:00');
  expect(root.querySelector('dialog[open]')?.textContent).toContain(
    'Choose when Français is published',
  );
  expect(root.querySelector('dialog[open] bx-form-field .error')?.textContent).toContain(
    'The publication time is in the past.',
  );
  expect(restored?.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(restored);
  expect(pageApi.change).toHaveBeenCalledTimes(1);
  expect(pageApi.publicationCheck).toHaveBeenCalledTimes(1);
  root.remove();
});

it('shows the existing waiting-time copy for a limited withdrawal without announcing success', async () => {
  permissions = ['page.write', 'page.publish'];
  pageApi.change.mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
  const { root, fixture } = await open(false, true);
  const withdrawn = jest.fn();
  fixture.componentInstance.withdrawn.subscribe(withdrawn);
  button(root, 'English', 'Unpublish').click();
  await settle(fixture);
  confirmation(root, 'Confirm').click();
  await settle(fixture);
  expect(root.querySelector('.strip [role=status]')?.textContent?.trim()).toBe(
    'Too many requests. Please try again in 2 minutes, 5 seconds.',
  );
  expect(root.textContent).not.toContain('The change could not be saved.');
  expect(withdrawn).not.toHaveBeenCalled();
});

it('names schedule cancellation separately and emits a withdrawal only for a public page language', async () => {
  permissions = ['page.write', 'page.publish'];
  const { root, fixture } = await open(false, true);
  let server: AdminLanguageStates = {
    languages: journey.languages.map(item =>
      item.locale === 'fr'
        ? { ...item, state: 'scheduled', publishAt: '2099-06-15T12:00:00Z', transitions: ['draft'] }
        : item,
    ),
  };
  fixture.componentRef.setInput('initialStates', server.languages);
  pageApi.change.mockImplementation((_id, locale, change) => {
    server = {
      languages: server.languages.map(item =>
        item.locale === locale
          ? {
              ...item,
              state: change.to,
              publishAt: null,
              version: item.version + 1,
              transitions: change.to === 'draft' ? ['published', 'scheduled'] : item.transitions,
            }
          : item,
      ),
    };
    return of(server);
  });
  await settle(fixture);
  const withdrawn = jest.fn();
  fixture.componentInstance.withdrawn.subscribe(withdrawn);
  button(root, 'Français', 'Cancel schedule').click();
  await settle(fixture);
  expect(root.querySelector('dialog[open]')?.textContent).toContain(
    'Cancel the scheduled publication of Français? It stays a draft and will not be published automatically.',
  );
  expect(root.querySelector('dialog[open]')?.textContent).not.toContain('leaves the sitemap');
  confirmation(root, 'Confirm').click();
  await settle(fixture);
  expect(withdrawn).not.toHaveBeenCalled();
  button(root, 'English', 'Unpublish').click();
  await settle(fixture);
  confirmation(root, 'Confirm').click();
  await settle(fixture);
  expect(withdrawn).toHaveBeenCalledTimes(1);
  expect(withdrawn).toHaveBeenCalledWith(['en']);
});

it('shows trashed page languages without repeating the notice or exposing per-language actions', async () => {
  const { fixture, root } = await open(false, true);
  fixture.componentRef.setInput('readonly', true);
  await settle(fixture);
  expect(root.querySelectorAll('.rows .row')).toHaveLength(journey.languages.length);
  expect(root.querySelectorAll('.rows button')).toHaveLength(0);
  expect(root.textContent).not.toContain('This content is in the trash');
  expect(root.querySelector('.strip > [role="status"]')).toBeNull();
});

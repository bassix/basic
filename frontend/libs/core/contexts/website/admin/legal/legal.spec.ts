import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  type AdminMe,
  ApiError,
  AuthApi,
  LegalAdminApi,
  type LegalRevision,
  UsersAdminApi,
} from '@basic/api';
import {
  FAKE_ADMIN,
  FAKE_API_OPTIONS,
  FAKE_EDITORIAL,
  FAKE_PASSWORD,
  FakeAuthApi,
  FakeLegalAdminApi,
  FakeUsersAdminApi,
} from '@basic/api/fake';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { firstValueFrom, map, of, switchMap, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../testing/dialog';
import { find, frame } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { onGermanSite } from '../../../../testing/site-languages';

import { AdminLegalEditor } from './admin-legal-editor';
import { AdminLegal } from './legal';
import { authorOf, templateText } from './legal-data';

const TOKEN = { ts0: 1, ts: 1, nonce: '0'.repeat(32), sig: '0'.repeat(64) };
let harness: RouterTestingHarness;

async function open(
  url: string,
  account: AdminMe = FAKE_ADMIN,
  permissions?: string[],
): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([
        { path: 'settings/legal', component: AdminLegal },
        { path: 'settings/legal/:kind/:locale', component: AdminLegalEditor },
      ]),
      { provide: AuthApi, useClass: FakeAuthApi },
      { provide: LegalAdminApi, useClass: FakeLegalAdminApi },
      { provide: UsersAdminApi, useClass: FakeUsersAdminApi },
      { provide: FAKE_API_OPTIONS, useValue: { delayMs: 0, failWith: null } },
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).follow('en');
  const session = TestBed.inject(AdminSession);

  await session.signIn({ email: account.email, password: FAKE_PASSWORD, hp: '', ...TOKEN });
  if (permissions !== undefined) {
    await session.update({ ...account, permissions });
  }
  harness = await RouterTestingHarness.create(url);
  await quiet();

  return harness.fixture.nativeElement as HTMLElement;
}

async function quiet(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await settle(harness.fixture);
  }

  await frame();
  harness.fixture.detectChanges();
}

function type(root: HTMLElement, selector: string, value: string): void {
  const field = find<HTMLInputElement | HTMLTextAreaElement>(root, selector);

  field.value = value;
  field.dispatchEvent(new Event('input'));
  field.dispatchEvent(new Event('blur'));
}

function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    candidate => candidate.textContent?.trim() === label,
  );

  if (found === undefined) {
    throw new Error(`no button ${label}`);
  }

  return found;
}

const labels = (root: HTMLElement): string[] =>
  Array.from(root.querySelectorAll('.actions button')).map(item => item.textContent?.trim() ?? '');
const text = (root: HTMLElement): string => root.textContent?.replace(/\s+/g, ' ') ?? '';
const api = (): LegalAdminApi => TestBed.inject(LegalAdminApi);

beforeAll(() => polyfillDialog());

afterEach(() => {
  sessionStorage.clear();
  jest.restoreAllMocks();
});

describe('AdminLegal', () => {
  it('lists every kind with a line per language that says what the website shows', async () => {
    const root = await open('/settings/legal');

    expect(
      Array.from(root.querySelectorAll('bx-card [role="heading"]')).map(h => h.textContent?.trim()),
    ).toEqual(['Legal notice', 'Privacy policy', 'Terms and conditions']);
    expect(root.querySelectorAll('a.document')).toHaveLength(3 * SUPPORTED_LOCALES.length);
    const privacy = find<HTMLAnchorElement>(root, 'a.document[href="/settings/legal/privacy/en"]');

    expect(privacy.textContent).toContain('English');
    expect(privacy.textContent).toContain('Published');
    expect(find(root, 'a.document[href="/settings/legal/imprint/de"]').textContent).toContain(
      'Draft waiting',
    );
    expect(find(root, 'a.document[href="/settings/legal/terms/it"]').textContent).toContain(
      'Starter text',
    );
  });
});

describe('AdminLegalEditor', () => {
  it('opens the draft with its facts, the placeholders as a plain list and a deleted author named so (#592)', async () => {
    const root = await open('/settings/legal/imprint/de');

    expect(find(root, '#legal-document').textContent?.trim()).toBe('Legal notice · Deutsch');
    expect(find<HTMLTextAreaElement>(root, 'textarea').rows).toBe(16);
    expect(find<HTMLInputElement>(root, 'bx-input input').value).toBe('Impressum');
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toContain(
      '{{ operator.public.legalName }}',
    );
    expect(text(root)).toContain('The starter text (nothing published yet)');
    expect(text(root)).toContain('by a deleted user');
    expect(text(root)).not.toContain('Started from the template');
    expect(text(root)).not.toContain('No template is available');
    expect(
      Array.from(root.querySelectorAll('.placeholder .key')).map(key => key.textContent),
    ).toContain('{{ operator.public.legalName }}');
    expect(text(root)).toContain('Contact, shown protected on the website');
  });

  it('prefills from the API without writing, preserves placeholders and first saves on base zero', async () => {
    await open('/settings/legal');
    const fake = api();
    const documents = fake.documents.bind(fake);
    const source = {
      title: 'Template title',
      body: '## Section\n\n{{ operator.public.legalName }}.\n',
    };

    jest
      .spyOn(fake, 'documents')
      .mockImplementation(() =>
        documents().pipe(
          map(items =>
            items.map(item =>
              item.kind === 'terms' && item.locale === 'en'
                ? { ...item, template: `# ${source.title}\n\n${source.body}` }
                : item,
            ),
          ),
        ),
      );
    const create = jest.spyOn(fake, 'createDraft');
    const revise = jest.spyOn(fake, 'reviseDraft');
    const revision = jest.spyOn(fake, 'revision');

    await harness.navigateByUrl('/settings/legal/terms/en');
    await quiet();
    const root = harness.fixture.nativeElement as HTMLElement;

    expect(find<HTMLInputElement>(root, 'bx-input input').value).toBe(source.title);
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe(source.body);
    expect(text(root)).toContain('Started from the template');
    expect(create).not.toHaveBeenCalled();
    expect(revise).not.toHaveBeenCalled();
    expect(revision).not.toHaveBeenCalled();
    expect((harness.routeDebugElement?.componentInstance as AdminLegalEditor).canLeave()).toBe(
      true,
    );

    find(root, '.actions button[type="submit"]').click();
    await quiet();

    expect(create).toHaveBeenCalledWith('terms', 'en', source, 0);
    expect(create).toHaveBeenCalledTimes(1);
    expect(text(root)).not.toContain('Started from the template');
    expect(text(root)).toContain('Draft Revision 1');
  });

  it('leaves a missing language template empty with a clear hint and no writes', async () => {
    await open('/settings/legal');
    const create = jest.spyOn(api(), 'createDraft');

    await harness.navigateByUrl('/settings/legal/terms/it');
    await quiet();
    const root = harness.fixture.nativeElement as HTMLElement;

    expect(find<HTMLInputElement>(root, 'bx-input input').value).toBe('');
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('');
    expect(text(root)).toContain(
      'No template is available in this language. Start with an empty text.',
    );
    expect(text(root)).not.toContain('Started from the template');
    expect(create).not.toHaveBeenCalled();
  });

  it('opens the published revision unchanged without a template hint', async () => {
    const root = await open('/settings/legal/privacy/en');

    expect(find<HTMLInputElement>(root, 'bx-input input').value).toBe('Privacy policy');
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('We keep what you send us.');
    expect(text(root)).not.toContain('Started from the template');
    expect(text(root)).not.toContain('No template is available');
  });

  it('keeps the template comment, sections and placeholders when moving the page heading into the title', () => {
    const comment = '<!-- Template: adapt before publication. -->\n\n';
    const body = '## Section\n\n{{operator.public.legalName}}\n';

    expect(templateText(`${comment}# Page title\n\n${body}`)).toEqual({
      title: 'Page title',
      body: comment + body,
    });
  });

  it.each(SUPPORTED_LOCALES)('provides both template hints in %s', async locale => {
    const catalogue = await new AdminTranslationLoader().getTranslation(locale);
    const admin = catalogue['admin'] as {
      legal: { template: { started: string; missing: string } };
    };
    const hints = admin.legal.template;

    expect(hints.started.trim().length).toBeGreaterThan(0);
    expect(hints.missing.trim().length).toBeGreaterThan(0);
    if (locale !== 'en') {
      expect(hints.started).not.toBe('Started from the template');
      expect(hints.missing).not.toBe(
        'No template is available in this language. Start with an empty text.',
      );
    }
  });

  it('keeps a trashed revision author named instead of treating the account as deleted', async () => {
    const list = jest.spyOn(FakeUsersAdminApi.prototype, 'list').mockReturnValue(
      of([
        {
          ...FAKE_EDITORIAL,
          id: '00000000-0000-4000-8000-0000000000ff',
          status: 'trash' as const,
          createdAt: '2031-03-04T10:00:00+00:00',
          lastLoginAt: null,
          invitation: null,
        },
      ]),
    );
    const root = await open('/settings/legal/imprint/de');
    expect(list).toHaveBeenCalledWith({ includeTrash: true });
    expect(text(root)).toContain('Eda Editorial');
    expect(text(root)).not.toContain('by a deleted user');
  });

  it('names the author only for those who may read the user list', () => {
    const users = [{ id: 'a', displayName: null, email: 'a@example.org' }] as never;

    expect(authorOf('me', 'me', null).key).toBe('admin.legal.author.you');
    expect(authorOf('a', 'me', null).key).toBe('admin.legal.author.other');
    expect(authorOf('a', 'me', users)).toEqual({
      key: 'admin.legal.author.named',
      name: 'a@example.org',
    });
    expect(authorOf('gone', 'me', users).key).toBe('admin.legal.author.deleted');
  });

  it('saves a revision with the version it saw and previews the saved draft from the API only', async () => {
    const root = await open('/settings/legal/imprint/de');
    const revise = jest.spyOn(api(), 'reviseDraft');
    const preview = jest.spyOn(api(), 'preview');

    type(root, 'textarea', 'New text <script>alert(1)</script>');
    harness.fixture.detectChanges();
    expect(text(root)).toContain('Save the draft to preview your changes.');
    expect(labels(root)).not.toContain('Show preview');

    find(root, '.actions button[type="submit"]').click();
    await quiet();

    expect(revise).toHaveBeenCalledWith('fake-legal-2', 1, {
      title: 'Impressum',
      body: 'New text <script>alert(1)</script>',
    });
    button(root, 'Show preview').click();
    await quiet();

    expect(preview).toHaveBeenCalledWith('fake-legal-2');
    const page = find(root, 'article.page');

    expect(page.querySelector('script')).toBeNull();
    expect(page.textContent).toContain('New text <script>alert(1)</script>');
  });

  it('says beside the preview that a comment has no end, and nothing while all have one', async () => {
    const root = await open('/settings/legal/imprint/de');

    for (const [body, damaged] of [
      ['<!-- note -->', false],
      ['<!-- note', true],
      ['<!-- first --> text <!-- second -->', false],
      ['<!-- first <!-- second -->', true],
    ] as const) {
      type(root, 'textarea', body);
      find(root, '.actions button[type="submit"]').click();
      await quiet();
      button(root, 'Show preview').click();
      await quiet();
      expect(text(root).includes('A comment in this text has no end.')).toBe(damaged);
    }
  });

  it('keeps the text and offers to reload on a 409; the reload brings the stored text back', async () => {
    const root = await open('/settings/legal/imprint/de');

    jest
      .spyOn(api(), 'reviseDraft')
      .mockReturnValue(throwError(() => new ApiError(409, { code: 'version_conflict' })));
    type(root, 'textarea', 'My unsaved work');
    find(root, '.actions button[type="submit"]').click();
    await quiet();

    expect(text(root)).toContain('Someone else changed this text');
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('My unsaved work');

    button(root, 'Reload current text').click();
    await quiet();

    expect(text(root)).not.toContain('Someone else changed this text');
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toContain('Angaben gemäß');
  });

  it('creates a first draft only while the document is as it opened', async () => {
    const root = await open('/settings/legal/terms/en');
    const create = jest.spyOn(api(), 'createDraft');

    type(root, 'bx-input input', 'Terms');
    type(root, 'textarea', 'Our terms.');
    // another editor starts a draft meanwhile
    await new Promise(resolve =>
      api()
        .createDraft('terms', 'en', { title: 'Theirs', body: 'Their terms.' })
        .subscribe(resolve),
    );
    create.mockClear();
    find(root, '.actions button[type="submit"]').click();
    await quiet();

    expect(create).not.toHaveBeenCalled();
    expect(text(root)).toContain('Someone else changed this text');
  });

  it('sends the live revision it saw with a first draft: a publication between check and create is a 409', async () => {
    const root = await open('/settings/legal/terms/en');
    const fake = api();
    const seen = await firstValueFrom(fake.documents());
    const create = jest.spyOn(fake, 'createDraft');

    // the check still sees the document as it opened; another editor publishes right after it
    jest.spyOn(fake, 'documents').mockImplementation(() => {
      const theirs = fake.createDraft('terms', 'en', { title: 'Theirs', body: 'Theirs.' });

      return theirs.pipe(
        switchMap(draft => fake.publish(draft.id, draft.version)),
        map(() => seen),
      );
    });
    type(root, 'bx-input input', 'Terms');
    type(root, 'textarea', 'Our terms.');
    find(root, '.actions button[type="submit"]').click();
    await quiet();

    expect(create).toHaveBeenLastCalledWith(
      'terms',
      'en',
      { title: 'Terms', body: 'Our terms.' },
      0,
    );
    expect(text(root)).toContain('Someone else changed this text');
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('Our terms.');
    expect(text(root)).toContain('Draft None');
  });

  it('shows the heading refusal on the text field', async () => {
    const root = await open('/settings/legal/imprint/de');

    jest.spyOn(api(), 'reviseDraft').mockReturnValue(
      throwError(
        () =>
          new ApiError(422, {
            code: 'validation',
            violations: [{ field: 'body', code: 'heading' }],
          }),
      ),
    );
    type(root, 'textarea', '# Heading');
    find(root, '.actions button[type="submit"]').click();
    await quiet();

    expect(text(root)).toContain('Remove the heading');
  });

  it('publishes the saved draft after the confirmation, with the version it saw', async () => {
    const root = await open('/settings/legal/imprint/de');
    const publish = jest.spyOn(api(), 'publish');

    button(root, 'Publish').click();
    await quiet();
    expect(document.body.textContent).toContain(
      'It replaces “Legal notice · Deutsch” on the website at once.',
    );
    Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))
      .filter(candidate => candidate.textContent?.trim() === 'Publish')
      .at(-1)
      ?.click();
    await quiet();

    expect(publish).toHaveBeenCalledWith('fake-legal-2', 1);
    expect(text(root)).toContain('On the website Revision 1');
    expect(text(root)).toContain('Draft None');
    expect(find<HTMLButtonElement>(root, '.actions bx-button:last-child button').disabled).toBe(
      true,
    );
  });

  it('offers saving only with legal.write and publishing only with legal.publish', async () => {
    const reader = await open('/settings/legal/imprint/de', FAKE_EDITORIAL, [
      'admin.access',
      'legal.read',
    ]);

    expect(labels(reader)).not.toContain('Save draft');
    expect(labels(reader)).not.toContain('Publish');
    expect(find<HTMLTextAreaElement>(reader, 'textarea').readOnly).toBe(true);
  });

  it('lets editorial staff without publish right save, but not publish', async () => {
    const writer = await open('/settings/legal/imprint/de', FAKE_EDITORIAL, [
      'admin.access',
      'legal.read',
      'legal.write',
    ]);

    expect(labels(writer)).toContain('Save draft');
    expect(labels(writer)).not.toContain('Publish');
  });

  it('continues an outdated draft as a new draft on the live revision and keeps its text', async () => {
    await open('/settings/legal/privacy/en');
    const fake = api();
    const draft = (title: string): Promise<LegalRevision> =>
      new Promise(resolve =>
        fake.createDraft('privacy', 'en', { title, body: `${title}.` }).subscribe(resolve),
      );

    // two drafts on revision 1; the second goes live, the first is outdated
    await draft('Mine');
    const theirs = await draft('Theirs');

    await new Promise(resolve => fake.publish(theirs.id, theirs.version).subscribe(resolve));
    await harness.navigateByUrl('/settings/legal');
    await harness.navigateByUrl('/settings/legal/privacy/en');
    await quiet();
    const root = harness.fixture.nativeElement as HTMLElement;

    expect(text(root)).toContain('This draft can no longer be published');
    expect(find<HTMLButtonElement>(root, '.actions bx-button:last-child button').disabled).toBe(
      true,
    );

    button(root, 'Continue as a new draft').click();
    await quiet();

    expect(text(root)).not.toContain('This draft can no longer be published');
    expect(find<HTMLInputElement>(root, 'bx-input input').value).toBe('Mine');
    const create = jest.spyOn(fake, 'createDraft');

    type(root, 'textarea', 'Mine, with theirs.');
    find(root, '.actions button[type="submit"]').click();
    await quiet();

    // based on the live revision 3 the editor saw (1 seeded, 2 mine, 3 theirs)
    expect(create).toHaveBeenCalledWith(
      'privacy',
      'en',
      { title: 'Mine', body: 'Mine, with theirs.' },
      3,
    );
    expect(text(root)).not.toContain('Someone else changed this text');
  });

  it('shows the conflict message when publishing meets a newer version, and publishes nothing', async () => {
    const root = await open('/settings/legal/imprint/de');

    jest
      .spyOn(api(), 'publish')
      .mockReturnValue(throwError(() => new ApiError(409, { code: 'version_conflict' })));
    button(root, 'Publish').click();
    await quiet();
    Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))
      .filter(candidate => candidate.textContent?.trim() === 'Publish')
      .at(-1)
      ?.click();
    await quiet();

    expect(text(root)).toContain('Someone else changed this text');
    expect(text(root)).toContain('On the website The starter text');
    expect(labels(root)).toContain('Reload current text');
  });

  it('keeps the publication it showed as the baseline: a newer one by another editor is a conflict, never replaced', async () => {
    const root = await open('/settings/legal/imprint/de');
    const fake = api();
    const documents = fake.documents.bind(fake);

    // another editor publishes B between this publish answer and the read of the overview
    jest.spyOn(fake, 'documents').mockImplementationOnce(() =>
      fake.createDraft('imprint', 'de', { title: 'Theirs', body: 'Theirs.' }).pipe(
        switchMap(draft => fake.publish(draft.id, draft.version)),
        switchMap(() => documents()),
      ),
    );
    button(root, 'Publish').click();
    await quiet();
    Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))
      .filter(candidate => candidate.textContent?.trim() === 'Publish')
      .at(-1)
      ?.click();
    await quiet();

    expect(text(root)).toContain('Someone else changed this text');
    const create = jest.spyOn(fake, 'createDraft');

    type(root, 'textarea', 'Mine, after publishing.');
    find(root, '.actions button[type="submit"]').click();
    await quiet();

    expect(text(root)).toContain('Someone else changed this text');
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('Mine, after publishing.');
    // no draft on B's revision: either none was sent, or it named A's revision 1 and was refused
    expect(create.mock.calls.every(call => call[3] === 1)).toBe(true);
    const live = (await firstValueFrom(fake.documents())).find(
      item => item.kind === 'imprint' && item.locale === 'de',
    );

    expect([live?.published?.title, live?.draft]).toEqual(['Theirs', null]);
  });

  it('starts a new draft after publishing without a false conflict', async () => {
    const root = await open('/settings/legal/imprint/de');
    const create = jest.spyOn(api(), 'createDraft');

    button(root, 'Publish').click();
    await quiet();
    Array.from(document.body.querySelectorAll<HTMLButtonElement>('button'))
      .filter(candidate => candidate.textContent?.trim() === 'Publish')
      .at(-1)
      ?.click();
    await quiet();
    type(root, 'textarea', 'After publishing.');
    find(root, '.actions button[type="submit"]').click();
    await quiet();

    expect(create).toHaveBeenCalledTimes(1);
    expect(text(root)).not.toContain('Someone else changed this text');
  });

  it.each([
    [500, 'Legal texts unavailable'],
    [404, 'Document not found'],
  ])('shows the error state of a failed load (%s)', async (status, title) => {
    await open('/settings/legal');
    jest.spyOn(api(), 'documents').mockReturnValue(throwError(() => new ApiError(status)));
    await harness.navigateByUrl('/settings/legal/imprint/de');
    await quiet();
    const root = harness.fixture.nativeElement as HTMLElement;

    expect(find(root, 'bx-error-state').textContent).toContain(title);
    expect(root.querySelector('form')).toBeNull();
  });

  it('shows an unknown kind as not found without asking the API', async () => {
    const root = await open('/settings/legal/cookies/en');

    expect(find(root, 'bx-error-state').textContent).toContain('Document not found');
  });
});

it('lists the documents in the order of the languages of the site (issue 3053)', () =>
  onGermanSite(async () => {
    const root = await open('/settings/legal');
    const languages = [...root.querySelectorAll('a.document[href*="/privacy/"]')].map(link =>
      link.getAttribute('href')?.split('/').at(-1),
    );

    expect(languages.slice(0, 2)).toEqual(['de', 'en']);
  }));

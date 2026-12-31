import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NavigationCancel, NavigationEnd, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ApiError, MediaAdminApi, ModuleState, OutboxApi, SiteApi } from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { Dialog, Pagination, ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type MediaAsset, MediaPicker } from '@basic/contexts/media';
import {
  type CampaignPreview,
  NewsletterCampaignsApi,
  NewsletterListsApi,
} from '@basic/contexts/newsletter/api';
import {
  FakeNewsletterCampaignsApi,
  FakeNewsletterListsApi,
} from '@basic/contexts/newsletter/api/fake';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { delayWhen, filter, firstValueFrom, type Observable, of, Subject, throwError } from 'rxjs';

import { confirmLeave } from '../../../features/admin-layout/leave-guard';
import { polyfillDialog } from '../../../testing/dialog';
import { find, frame, plainText, settleAlerts } from '../../../testing/dom';
import { languageTabs, onGermanSite } from '../../../testing/site-languages';
import {
  AdminCampaignRecipientsApi,
  CAMPAIGN_RECIPIENT_SESSION,
  type CampaignRecipientQuery,
  CampaignRecipientsApi,
} from '../api/campaign-recipients';
import { fakeRecipientRead } from '../api/fake/fake-campaign-recipients';

import { CampaignRecipients } from './campaign-recipients/campaign-recipients';
import { INSPECTION_STATE } from './campaign-recipients/campaign-recipients-history';
import { AdminNewsletterCampaignEditor } from './newsletter-campaign-editor';
import { AdminNewsletterCampaigns } from './newsletter-campaigns';

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  await frame();
  fixture.detectChanges();
  await fixture.whenStable();
  // The preview's RxJS timer(0) is not an Angular pending task. Drain its turn before installing fake timers.
  await new Promise(resolve => setTimeout(resolve));
  fixture.detectChanges();
}

@Component({ template: 'Subscriber' })
class Subscriber {}

const ID = '018f0000-0000-7000-8000-0000000000c1';

describe('AdminNewsletterCampaignEditor', () => {
  function configure(
    permissions: readonly string[],
    api: NewsletterCampaignsApi = new FakeNewsletterCampaignsApi(),
    listsApi: NewsletterListsApi = new FakeNewsletterListsApi(),
    site: Observable<unknown> = of({ timezone: 'Europe/Berlin' }),
  ) {
    polyfillDialog();
    const rights = signal(permissions);
    const account = signal(FAKE_ADMIN.id);
    const generation = signal(1);
    const inspect = jest.spyOn(api, 'inspectRecipients').mockImplementation(query => {
      const page = fakeRecipientRead(query, {
        ...FAKE_ADMIN,
        id: account(),
        permissions: [...rights()],
        modules: ['newsletter'],
      });
      // The owner needs paging and privacy metadata, not 25 copies of the same recipient cell.
      return of({ ...page, items: page.items.slice(0, 3) });
    });
    TestBed.configureTestingModule({
      providers: [
        provideLocationMocks(),
        { provide: CampaignRecipientsApi, useClass: AdminCampaignRecipientsApi },
        { provide: CAMPAIGN_RECIPIENT_SESSION, useExisting: AdminSession },
        { provide: OutboxApi, useValue: {} },
        provideRouter([
          { path: 'newsletter/subscribers/:id', component: Subscriber },
          {
            path: 'newsletter/campaigns',
            component: AdminNewsletterCampaigns,
          },
          {
            path: 'newsletter/campaigns/:id',
            component: AdminNewsletterCampaignEditor,
            canDeactivate: [confirmLeave],
          },
        ]),
        provideTransloco({
          config: {
            availableLangs: [...SUPPORTED_LOCALES],
            defaultLang: 'en',
            reRenderOnLangChange: true,
          },
          loader: AdminTranslationLoader,
        }),
        { provide: NewsletterCampaignsApi, useValue: api },
        { provide: NewsletterListsApi, useValue: listsApi },
        { provide: SiteApi, useValue: { get: () => site } },
        {
          provide: MediaAdminApi,
          useValue: {
            list: () => of({ items: [], total: 0, page: 1, pages: 1 }),
            folders: () => of({ items: [], total: 0, page: 1, pages: 1 }),
          },
        },
        {
          provide: AdminSession,
          useValue: {
            can: (a: string) => rights().includes(a),
            generation,
            me: () => ({ ...FAKE_ADMIN, id: account() }),
          },
        },
      ],
    });
    TestBed.inject(ModuleState).adopt(['newsletter']);
    return { inspect, rights, account, generation };
  }

  async function render(
    id: string,
    permissions: readonly string[],
    api: NewsletterCampaignsApi = new FakeNewsletterCampaignsApi(),
    listsApi: NewsletterListsApi = new FakeNewsletterListsApi(),
    site: Observable<unknown> = of({ timezone: 'Europe/Berlin' }),
    context = '',
  ) {
    const authorization = configure(permissions, api, listsApi, site);
    await TestBed.inject(AdminLanguage).choose('en');
    const router = TestBed.inject(Router);
    const navigate = jest.spyOn(router, 'navigate');
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl(
      `/newsletter/campaigns/${id}${context}`,
      AdminNewsletterCampaignEditor,
    );
    const fixture = harness.fixture;
    await settle(fixture);
    return {
      api,
      harness,
      ...authorization,
      router,
      navigate,
      page,
      fixture,
      el: fixture.nativeElement as HTMLElement,
    };
  }

  const type = async (
    fixture: ComponentFixture<unknown>,
    el: HTMLElement,
    selector: string,
    value: string,
  ) => {
    const field = find<HTMLInputElement | HTMLTextAreaElement>(el, selector);
    // A user cannot type into a disabled control; dispatchEvent alone would bypass that restriction.
    if (field.matches(':disabled')) return;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await settle(fixture);
  };

  const openDialogs = (fixture: ComponentFixture<unknown>) =>
    fixture.debugElement
      .queryAll(By.directive(Dialog))
      .filter(dialog => (dialog.componentInstance as Dialog).open());
  const button = (el: HTMLElement, label: string): HTMLButtonElement => {
    const control = [...el.querySelectorAll('bx-button')].find(
      b => b.textContent?.trim() === label,
    );
    if (!control) throw new Error('no button "' + label + '"');
    return find<HTMLButtonElement>(control, 'button');
  };
  const press = async (fixture: ComponentFixture<unknown>, el: HTMLElement, label: string) => {
    const dialog = openDialogs(fixture).at(-1)?.nativeElement as HTMLElement | undefined;
    button(dialog ?? el, label).click();
    await settle(fixture);
  };

  const ADMIN = [
    'newsletter.campaigns.read',
    'newsletter.campaigns.write',
    'newsletter.campaigns.send',
    'newsletter.subscribers.read',
  ];
  const EDITOR = ['newsletter.campaigns.read', 'newsletter.campaigns.write'];

  it.each(['tbody .row-link', '.cards .row-link'])(
    'keeps campaign list query and fragment through %s and editor Back',
    async selector => {
      configure(EDITOR);
      await TestBed.inject(AdminLanguage).choose('en');
      const router = TestBed.inject(Router);
      const context = '?page=2&size=20&other=a&other=b#rows';
      const listUrl = '/newsletter/campaigns' + context;
      const harness = await RouterTestingHarness.create(listUrl);
      const fixture = harness.fixture;
      const el = fixture.nativeElement as HTMLElement;
      await settle(fixture);
      const row = find<HTMLAnchorElement>(el, 'bx-table ' + selector);
      const target = row.getAttribute('href');
      expect(target).toContain(context);
      row.click();
      await settle(fixture);
      expect(router.url).toBe(target);
      const back = find<HTMLAnchorElement>(el, 'a.link');
      expect(back.getAttribute('href')).toBe(listUrl);
      back.click();
      await settle(fixture);
      expect(router.url).toBe(listUrl);
    },
  );

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const change = (
    fixture: ComponentFixture<unknown>,
    el: HTMLElement,
    selector: string,
    value: string,
  ): void => {
    const field = find<HTMLInputElement | HTMLTextAreaElement>(el, selector);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
  };
  const mail: CampaignPreview = {
    locale: 'en',
    subject: 'Latest',
    preheader: 'Inbox text',
    html: '<html><head><style>@media (prefers-color-scheme: dark) {body {color: white}}</style></head><body>Latest mail</body></html>',
    text: 'Latest text',
  };

  it('renders on load, debounces all text fields for 800 ms and replaces a running request immediately', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const preview = jest.spyOn(api, 'preview');
    const { fixture, el } = await render(ID, EDITOR, api);
    expect(preview.mock.calls[0]).toEqual([
      'en',
      expect.objectContaining({ subject: 'Autumn news' }),
      'sample',
    ]);
    const pending = new Subject<CampaignPreview>();
    preview.mockReturnValueOnce(pending).mockReturnValue(of(mail));
    jest.useFakeTimers();
    change(fixture, el, 'input[name="subject"]', 'Changed');
    expect(el.querySelector('.inline-preview')?.getAttribute('aria-busy')).toBe('true');
    expect(el.querySelector('.inline-preview .note')?.textContent).toContain('Updating…');
    expect(el.querySelector('.inline-preview iframe')?.getAttribute('srcdoc')).toContain(
      'class="card"',
    );
    await jest.advanceTimersByTimeAsync(799);
    expect(preview).toHaveBeenCalledTimes(1);
    change(fixture, el, 'input[name="preheader"]', 'Inbox');
    await jest.advanceTimersByTimeAsync(800);
    expect(preview).toHaveBeenCalledTimes(2);
    expect(pending.observed).toBe(true);
    change(fixture, el, 'textarea', 'Newest body');
    expect(pending.observed).toBe(false);
    pending.next({ ...mail, html: 'Obsolete mail' });
    expect(el.textContent).not.toContain('Obsolete mail');
    await jest.advanceTimersByTimeAsync(800);
    fixture.detectChanges();
    expect(preview).toHaveBeenLastCalledWith(
      'en',
      { subject: 'Changed', preheader: 'Inbox', body: 'Newest body' },
      'sample',
    );
    expect(el.querySelector('.inline-preview iframe')?.getAttribute('srcdoc')).toContain(
      'Latest mail',
    );
    expect(el.querySelector('.inline-preview')?.getAttribute('aria-busy')).toBe('false');
    button(el, 'Dark').click();
    fixture.detectChanges();
    expect(preview).toHaveBeenCalledTimes(3);
    expect(el.querySelector('.inline-preview iframe')?.getAttribute('srcdoc')).toContain(
      '@media all',
    );
  });

  it('keeps the preview salutation across languages and edits and ignores the other variants stale response', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const preview = jest.spyOn(api, 'preview');
    const { fixture, el } = await render(ID, EDITOR, api);
    expect(button(el, 'With name').getAttribute('aria-pressed')).toBe('true');
    const pending = new Subject<CampaignPreview>();
    preview.mockReturnValueOnce(pending).mockReturnValue(of(mail));
    jest.useFakeTimers();
    change(fixture, el, 'textarea', 'Hello {{name}}');
    await jest.advanceTimersByTimeAsync(800);
    expect(pending.observed).toBe(true);
    button(el, 'Without name').click();
    fixture.detectChanges();
    expect(pending.observed).toBe(false);
    await jest.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(preview).toHaveBeenLastCalledWith(
      'en',
      expect.objectContaining({ body: 'Hello {{name}}' }),
      'none',
    );
    pending.next({ ...mail, subject: 'Obsolete named subject', html: 'Obsolete named mail' });
    fixture.detectChanges();
    expect(el.querySelector('.inline-preview .inbox-line strong')?.textContent).toBe('Latest');
    expect(el.querySelector('.inline-preview iframe')?.getAttribute('srcdoc')).not.toContain(
      'Obsolete named mail',
    );
    el.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]?.click();
    fixture.detectChanges();
    change(fixture, el, 'input[name="subject"]', 'Hallo {{name}}');
    await jest.advanceTimersByTimeAsync(800);
    expect(preview).toHaveBeenLastCalledWith(
      'de',
      expect.objectContaining({ subject: 'Hallo {{name}}' }),
      'none',
    );
    expect(button(el, 'Without name').getAttribute('aria-pressed')).toBe('true');
    jest.useRealTimers();
    await press(fixture, el, 'Preview');
    expect(button(find(el, 'dialog[open]'), 'Without name').getAttribute('aria-pressed')).toBe(
      'true',
    );
    await press(fixture, el, 'With name');
    expect(preview).toHaveBeenLastCalledWith(
      'de',
      expect.objectContaining({ subject: 'Hallo {{name}}' }),
      'sample',
    );
  });

  it('suspends requests during IME and in a hidden tab, resumes with the newest text and cleans up', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const preview = jest.spyOn(api, 'preview');
    const { fixture, el } = await render(ID, EDITOR, api);
    const pending = new Subject<CampaignPreview>();
    preview.mockReturnValue(pending);
    jest.useFakeTimers();
    const field = find<HTMLTextAreaElement>(el, 'textarea');
    field.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    change(fixture, el, 'textarea', 'Composing');
    await jest.advanceTimersByTimeAsync(1000);
    expect(preview).toHaveBeenCalledTimes(1);
    field.dispatchEvent(new Event('compositionend', { bubbles: true }));
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(800);
    expect(pending.observed).toBe(true);
    const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    fixture.detectChanges();
    expect(pending.observed).toBe(false);
    change(fixture, el, 'textarea', 'Typed while hidden');
    await jest.advanceTimersByTimeAsync(1000);
    expect(preview).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(800);
    expect(preview).toHaveBeenLastCalledWith(
      'en',
      expect.objectContaining({ body: 'Typed while hidden' }),
      'sample',
    );
    expect(pending.observed).toBe(true);
    fixture.destroy();
    expect(pending.observed).toBe(false);
  });

  it('keeps the last valid mail and text on validation and network errors, and retries independently of saving', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const preview = jest.spyOn(api, 'preview');
    const { fixture, el } = await render(ID, EDITOR, api);
    preview
      .mockReturnValueOnce(
        throwError(
          () =>
            new ApiError(422, { violations: [{ field: 'content.en.body', code: 'placeholder' }] }),
        ),
      )
      .mockReturnValueOnce(throwError(() => new ApiError(503)))
      .mockReturnValue(of(mail));
    jest.useFakeTimers();
    change(fixture, el, 'textarea', 'Hello {{name}}');
    await jest.advanceTimersByTimeAsync(800);
    fixture.detectChanges();
    expect(el.querySelector('.inline-preview')?.textContent).toContain(
      'Inbox preview text cannot contain placeholders.',
    );
    expect(el.querySelector('.inline-preview')?.textContent).toContain(
      'The preview shows the last valid text.',
    );
    expect(el.querySelector('.inline-preview iframe')?.getAttribute('srcdoc')).toContain(
      'class="card"',
    );
    expect(find<HTMLTextAreaElement>(el, 'textarea').value).toBe('Hello {{name}}');
    expect(button(el, 'Save').disabled).toBe(false);
    button(el, 'Try again').click();
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(el.querySelector('.inline-preview .note')?.textContent).toContain(
      'The preview is out of date.',
    );
    expect(el.querySelector('.inline-preview bx-alert')?.textContent).toContain(
      'Your text is not lost.',
    );
    button(el, 'Try again').click();
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(el.querySelector('.inline-preview bx-alert')).toBeNull();
    expect(el.querySelector('.inline-preview iframe')?.getAttribute('srcdoc')).toContain(
      'Latest mail',
    );
  });

  it('shows the empty language state without fallback mail and previews each tab immediately', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const preview = jest.spyOn(api, 'preview');
    const { fixture, el } = await render('new', EDITOR, api);
    expect(el.querySelector('bx-empty-state')?.textContent).toContain('Nothing to preview yet');
    expect(preview).not.toHaveBeenCalled();
    await type(fixture, el, 'input[name="subject"]', 'English');
    await type(fixture, el, 'textarea', 'English body');
    jest.useFakeTimers();
    el.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]?.click();
    fixture.detectChanges();
    expect(el.querySelector('.inline-preview')?.textContent).toContain(
      'subscribers with this language receive the English text',
    );
    expect(el.querySelector('.inline-preview iframe')).toBeNull();
    change(fixture, el, 'input[name="subject"]', 'Deutsch');
    change(fixture, el, 'textarea', 'German body');
    await jest.advanceTimersByTimeAsync(800);
    expect(preview).toHaveBeenLastCalledWith(
      'de',
      expect.objectContaining({ body: 'German body' }),
      'sample',
    );
    el.querySelectorAll<HTMLButtonElement>('[role="tab"]')[0]?.click();
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(0);
    expect(preview).toHaveBeenLastCalledWith(
      'en',
      expect.objectContaining({ body: 'English body' }),
      'sample',
    );
  });

  it('opens the fullscreen preview of unsaved text with inbox, sizes, colours and plain text', async () => {
    const { api, fixture, el } = await render(ID, EDITOR);
    const preview = jest.spyOn(api, 'preview').mockReturnValue(of(mail));
    await type(fixture, el, 'textarea', 'Unsaved message');
    await press(fixture, el, 'Preview');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    expect(dialog.getAttribute('data-placement')).toBe('fullscreen');
    expect(dialog.textContent).toContain('Preview: English');
    expect(dialog.querySelector('.plain-text')?.textContent).toBe('Latest text');
    expect(dialog.querySelector('.inbox-line')?.textContent).toContain('Inbox text');
    expect(preview).toHaveBeenLastCalledWith(
      'en',
      expect.objectContaining({ body: 'Unsaved message' }),
      'sample',
    );
    const calls = preview.mock.calls.length;
    await press(fixture, el, 'Desktop');
    expect(dialog.querySelector('bx-mail-preview')?.getAttribute('data-width')).toBe('wide');
    await press(fixture, el, 'Dark');
    expect(dialog.querySelector('iframe')?.getAttribute('srcdoc')).toContain('@media all');
    await press(fixture, el, 'Phone');
    expect(dialog.querySelector('bx-mail-preview')?.getAttribute('data-width')).toBe('narrow');
    expect(preview).toHaveBeenCalledTimes(calls);
    await press(fixture, el, 'Back to editing');
    expect(openDialogs(fixture)).toHaveLength(0);
  });

  it('links a document by its id: the selected words become the link text, else the title of the document', async () => {
    const { fixture, el } = await render(ID, [...EDITOR, 'media.read']);
    const document: MediaAsset = {
      id: '019ABAAA-0000-7000-8000-000000000002',
      kind: 'document',
      status: 'ready',
      releaseState: 'public',
      releaseRevision: 1,
      publicUrl: null,
      originalUrl: '',
      key: null,
      width: null,
      height: null,
      variants: [],
      title: { en: 'Price list [2026]' },
      alt: {},
      version: 1,
    };
    const link = '](media:019abaaa-0000-7000-8000-000000000002)';
    await type(fixture, el, 'textarea', 'See our prices here.');
    const field = find<HTMLTextAreaElement>(el, 'textarea');
    field.setSelectionRange(8, 14);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await press(fixture, el, 'Link document');
    const picker = fixture.debugElement
      .queryAll(By.directive(MediaPicker))
      .map(found => found.componentInstance as MediaPicker)
      .find(found => found.kind() === 'document');
    if (!picker) throw new Error('Missing document picker');
    picker.selected.emit(document);
    await settle(fixture);
    expect(field.value).toBe('See our [prices' + link + ' here.');
    // Nothing selected: the title names the link, and what Markdown would read as markup is escaped.
    field.setSelectionRange(0, 0);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    picker.selected.emit(document);
    await settle(fixture);
    expect(field.value).toBe('[Price list \\[2026\\]' + link + 'See our [prices' + link + ' here.');
    // An image is not a document: the document picker inserts nothing for it.
    picker.selected.emit({ ...document, kind: 'image' });
    await settle(fixture);
    expect(field.value).toBe('[Price list \\[2026\\]' + link + 'See our [prices' + link + ' here.');
    // A label the server would not read is refused at the field of the text, counted in characters.
    const long = 'é'.repeat(500);
    await type(fixture, el, 'textarea', long + 'x');
    field.setSelectionRange(0, 501);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    picker.selected.emit(document);
    await settle(fixture);
    expect(field.value).toBe(long + 'x');
    expect(el.textContent).toContain('The text of this link is longer than 500 characters.');
    field.setSelectionRange(0, 500);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    picker.selected.emit(document);
    await settle(fixture);
    expect(field.value).toBe('[' + long + link + 'x');
    expect(el.textContent).not.toContain('longer than 500 characters');
  });

  it('inserts a media image at the remembered caret, preserves selected text and uses the end on a different tab', async () => {
    const { fixture, el } = await render(ID, [...EDITOR, 'media.read']);
    const asset: MediaAsset = {
      id: '019abaaa-0000-7000-8000-000000000001',
      kind: 'image',
      status: 'ready',
      releaseState: 'public',
      releaseRevision: 1,
      publicUrl: null,
      originalUrl: '',
      key: null,
      width: 10,
      height: 10,
      variants: [],
      title: {},
      alt: { en: 'A [photo]' },
      version: 1,
    };
    await type(fixture, el, 'textarea', 'BeforeAfter');
    const field = find<HTMLTextAreaElement>(el, 'textarea');
    field.setSelectionRange(6, 11);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await press(fixture, el, 'Insert image');
    const picker = fixture.debugElement
      .queryAll(By.directive(MediaPicker))
      .map(found => found.componentInstance as MediaPicker)
      .find(found => found.kind() === 'image');
    if (!picker) throw new Error('Missing image picker');
    picker.selected.emit(asset);
    await settle(fixture);
    expect(field.value).toBe('Before\n\n![A photo](media:' + asset.id + ')\n\nAfter');
    el.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]?.click();
    await settle(fixture);
    picker.selected.emit(asset);
    await settle(fixture);
    expect(find<HTMLTextAreaElement>(el, 'textarea').value).toBe('![](media:' + asset.id + ')\n\n');
  });

  it.each([
    ['new', ['Save']],
    ['draft', ['Save', 'Send test', 'Duplicate', 'Send or schedule']],
    ['scheduled', ['Save', 'Send test', 'Duplicate', 'Cancel campaign']],
    ['sending', ['Duplicate', 'Pause', 'Cancel campaign']],
    ['paused', ['Duplicate', 'Resume', 'Cancel campaign']],
    ['sent', ['Duplicate']],
    ['cancelled', ['Duplicate']],
  ] as const)('offers the toolbar for %s with at most one primary', async (state, labels) => {
    const api = new FakeNewsletterCampaignsApi();
    const base = await firstValueFrom(api.get(ID));
    jest
      .spyOn(api, 'get')
      .mockReturnValue(of({ ...base, status: state === 'new' ? 'draft' : state }));
    const { el } = await render(state === 'new' ? 'new' : ID, ADMIN, api);
    const toolbar = find<HTMLElement>(el, '.editor-toolbar');
    expect([...toolbar.querySelectorAll('bx-button')].map(b => b.textContent?.trim())).toEqual(
      labels,
    );
    expect(toolbar.querySelectorAll('bx-button[data-variant="primary"]')).toHaveLength(
      ['new', 'draft', 'scheduled', 'paused'].includes(state) ? 1 : 0,
    );
    expect(find<HTMLInputElement>(el, 'input[name="name"]').readOnly).toBe(
      !['new', 'draft', 'scheduled'].includes(state),
    );
  });

  it('creates a draft, retains the texts across tabs and navigates through the leave guard', async () => {
    const { api, navigate, router, page, fixture, el } = await render(
      'new',
      EDITOR,
      undefined,
      undefined,
      undefined,
      '?page=2&size=20&view=keep#rows',
    );
    const create = jest.spyOn(api, 'create');
    const update = jest.spyOn(api, 'update');
    const list = jest.spyOn(api, 'list');
    await type(fixture, el, 'input[name="name"]', 'Winter news');
    await type(fixture, el, 'input[name="subject"]', 'Winter');
    await type(fixture, el, 'bx-markdown-editor textarea', 'Hello **you**');
    const tabs = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    tabs.find(tab => tab.textContent?.trim() === 'Deutsch')?.click();
    await settle(fixture);
    await type(fixture, el, 'input[name="subject"]', 'Winter DE');
    await press(fixture, el, 'Save');
    expect(create).toHaveBeenCalledWith({
      name: 'Winter news',
      content: {
        en: { subject: 'Winter', preheader: '', body: 'Hello **you**' },
        de: { subject: 'Winter DE', preheader: '', body: '' },
      },
    });
    expect(navigate).toHaveBeenCalledWith(['/newsletter/campaigns', expect.any(String)], {
      replaceUrl: true,
      queryParams: { page: '2', size: '20', view: 'keep' },
      preserveFragment: true,
    });
    expect(page.canLeave()).toBe(true);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Saved.');
    expect(el.textContent).toContain('[Unsubscribe]({{unsubscribeUrl}})');
    const createdId = router.url.split('?')[0]?.split('/').at(-1) ?? '';
    const created = await firstValueFrom(api.get(createdId));
    const context = '?page=2&size=20&view=keep#rows';
    expect(router.url).toBe('/newsletter/campaigns/' + created.id + context);
    await type(fixture, el, 'input[name="name"]', 'Winter news revised');
    await press(fixture, el, 'Save');
    expect(update).toHaveBeenCalledWith(created.id, created.version, {
      name: 'Winter news revised',
      content: {
        en: { subject: 'Winter', preheader: '', body: 'Hello **you**' },
        de: { subject: 'Winter DE', preheader: '', body: '' },
      },
    });
    expect(router.url).toBe('/newsletter/campaigns/' + created.id + context);
    const back = find<HTMLAnchorElement>(el, 'a.link');
    expect(back.getAttribute('href')).toBe('/newsletter/campaigns' + context);
    back.click();
    await settle(fixture);
    expect(router.url).toBe('/newsletter/campaigns' + context);
    expect(list).toHaveBeenLastCalledWith(2, 20);
  });

  it('duplicates saved text and navigates without the leave guard blocking the copy', async () => {
    const { api, router, page, fixture, el } = await render(
      ID,
      EDITOR,
      undefined,
      undefined,
      undefined,
      '?page=2&size=20#rows',
    );
    expect(el.querySelector('a.link')?.getAttribute('href')).toBe(
      '/newsletter/campaigns?page=2&size=20#rows',
    );
    const duplicate = jest.spyOn(api, 'duplicate');
    await press(fixture, el, 'Duplicate');
    expect(duplicate).toHaveBeenCalledWith(ID);
    expect(router.url).not.toBe('/newsletter/campaigns/' + ID);
    expect(page.canLeave()).toBe(true);
    expect(router.parseUrl(router.url).queryParams).toEqual({
      page: '2',
      size: '20',
    });
    expect(router.parseUrl(router.url).fragment).toBe('rows');
    expect(find<HTMLInputElement>(el, 'input[name="name"]').value).toContain('(copy)');
  });

  it('tracks lists and segments in the leave guard and disables saved-text actions for any change', async () => {
    const listsApi = new FakeNewsletterListsApi();
    await firstValueFrom(
      listsApi.saveSegment(null, { name: 'English', criteria: { locale: 'en' } }),
    );
    const { api, page, fixture, el } = await render(ID, ADMIN, undefined, listsApi);
    const update = jest.spyOn(api, 'update');
    find<HTMLInputElement>(el, '.target input').click();
    const select = find<HTMLSelectElement>(el, '.target select');
    const selectedSegment = select.options[1]?.value ?? '';
    select.value = selectedSegment;
    select.dispatchEvent(new Event('change'));
    await settle(fixture);
    expect(button(el, 'Send test').disabled).toBe(true);
    expect(button(el, 'Duplicate').disabled).toBe(true);
    expect(button(el, 'Send or schedule').disabled).toBe(true);
    const decision = page.canLeave();
    await settle(fixture);
    await press(fixture, el, 'Keep editing');
    await expect(decision).resolves.toBe(false);
    await press(fixture, el, 'Save');
    expect(update).toHaveBeenCalledWith(
      ID,
      1,
      expect.objectContaining({
        target: { lists: ['018f0000-0000-7000-8000-0000000000a1'], segmentId: selectedSegment },
      }),
    );
    expect(page.canLeave()).toBe(true);
    await type(fixture, el, 'input[name="subject"]', 'Changed');
    const leave = page.canLeave();
    await settle(fixture);
    await press(fixture, el, 'Discard changes');
    await expect(leave).resolves.toBe(true);
  });

  it('locks fields during a pending save so its response cannot discard later typing', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const release = new Subject<void>();
    const update = api.update.bind(api);
    jest
      .spyOn(api, 'update')
      .mockImplementation((...args) => update(...args).pipe(delayWhen(() => release)));
    const { page, fixture, el } = await render(ID, ADMIN, api);
    await type(fixture, el, 'input[name="name"]', 'Winter');
    await press(fixture, el, 'Save');
    expect(page.canLeave()).toBe(false);
    const fields = [
      ...el.querySelectorAll('.content-panel input, .content-panel textarea, .target input'),
    ];
    expect(fields).toHaveLength(12);
    expect(fields.every(field => field.matches(':disabled'))).toBe(true);
    await type(fixture, el, 'input[name="name"]', 'Late edit');
    release.next();
    release.complete();
    await settle(fixture);
    expect(find<HTMLInputElement>(el, 'input[name="name"]').value).toBe('Winter');
    expect(page.canLeave()).toBe(true);
  });

  it.each([true, false])(
    'uses testRequired=%s and defaults to Later when opening send',
    async required => {
      const api = new FakeNewsletterCampaignsApi();
      const base = await firstValueFrom(api.get(ID));
      jest.spyOn(api, 'get').mockReturnValue(of({ ...base, testRequired: required }));
      const { fixture, el } = await render(ID, ADMIN, api);
      expect(button(el, 'Send or schedule').disabled).toBe(required);
      if (!required) {
        await press(fixture, el, 'Send or schedule');
        expect(el.querySelector('dialog[open] bx-radio-group')).not.toBeNull();
        expect(find<HTMLInputElement>(el, 'bx-radio-group input[value="later"]').checked).toBe(
          true,
        );
        expect(el.querySelector('input[name="when"]')).not.toBeNull();
        expect(button(el, 'Send to 3 subscribers').disabled).toBe(true);
      }
    },
  );

  it('sends only to chosen internal addresses, then schedules Later with the confirmed count', async () => {
    const { api, fixture, el } = await render(ID, ADMIN);
    const test = jest.spyOn(api, 'sendTest');
    const schedule = jest.spyOn(api, 'schedule');
    await press(fixture, el, 'Send test');
    find<HTMLInputElement>(el, 'bx-dialog bx-checkbox input').click();
    await settle(fixture);
    await press(fixture, el, 'Send test');
    expect(test).toHaveBeenCalledWith(ID, 'en', ['office@example.invalid'], 'sample');
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Test message queued.');
    expect(openDialogs(fixture)).toHaveLength(0);
    await press(fixture, el, 'Send or schedule');
    await type(fixture, el, 'input[name="when"]', '2099-12-01T09:30');
    await press(fixture, el, 'Send to 3 subscribers');
    expect(schedule).toHaveBeenCalledWith(ID, '2099-12-01T09:30:00+01:00', 3);
    expect(openDialogs(fixture)).toHaveLength(0);
    expect(el.querySelector('#campaign-status')?.parentElement?.textContent).toContain('Scheduled');
  });

  it('says "tested" only once the mail server accepted the test, and why a refused one failed', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const base = await firstValueFrom(api.get(ID));
    const tested = { ...base, tested: true, testedAt: '2026-11-26T12:40:58+00:00' };
    const get = jest
      .spyOn(api, 'get')
      .mockReturnValueOnce(of({ ...tested, testMail: { state: 'queued', reason: null } }))
      .mockReturnValueOnce(of({ ...tested, testMail: { state: 'queued', reason: null } }))
      .mockReturnValue(of({ ...tested, testMail: { state: 'failed', reason: 'payload_invalid' } }));
    // the poll starts with the first render: fake timers that still follow real time keep the render helpers working
    jest.useFakeTimers({ advanceTimers: true });
    const { fixture, el } = await render(ID, ADMIN, api);
    const status = (): string =>
      el.querySelector('#campaign-status')?.parentElement?.textContent ?? '';
    expect(status()).toContain('Test message queued.');
    expect(status()).not.toContain('Tested on');
    await jest.advanceTimersByTimeAsync(2000);
    fixture.detectChanges();
    expect(status()).toContain('Test message queued.');
    await jest.advanceTimersByTimeAsync(2000);
    fixture.detectChanges();
    expect(status()).toContain('Test message sending failed. The mail could not be built.');
    expect(status()).not.toContain('Tested on');
    // a failed test is final: the poll ends
    await jest.advanceTimersByTimeAsync(10000);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('sends Now using the current instant and reloads a changed recipient count without closing', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const base = await firstValueFrom(api.get(ID));
    jest.spyOn(api, 'get').mockReturnValue(of({ ...base, tested: true }));
    const audience = jest
      .spyOn(api, 'audience')
      .mockReturnValueOnce(
        of({
          recipients: 3,
          fallback: 1,
          perHour: 600,
          estimatedMinutes: 1,
          languages: {},
        }),
      )
      .mockReturnValue(
        of({ recipients: 4, fallback: 1, perHour: 600, estimatedMinutes: 1, languages: {} }),
      );
    const schedule = jest
      .spyOn(api, 'schedule')
      .mockReturnValueOnce(
        throwError(
          () =>
            new ApiError(409, {
              violations: [{ field: 'expectedRecipients', code: 'count_changed' }],
            }),
        ),
      )
      .mockReturnValue(of({ ...base, status: 'scheduled' }));
    const { fixture, el } = await render(ID, ADMIN, api);
    await press(fixture, el, 'Send or schedule');
    find<HTMLInputElement>(el, 'bx-radio-group input[value="now"]').click();
    await settle(fixture);
    expect(el.querySelector('input[name="when"]')).toBeNull();
    const before = Date.now();
    await press(fixture, el, 'Send to 3 subscribers');
    expect(audience).toHaveBeenCalledTimes(2);
    expect(el.textContent).toContain('Check the new number');
    expect(openDialogs(fixture)).toHaveLength(1);
    await press(fixture, el, 'Send to 4 subscribers');
    const at = schedule.mock.calls[1]?.[1] ?? '';
    expect(new Date(at).getTime()).toBeGreaterThanOrEqual(before);
    expect(new Date(at).getTime()).toBeLessThanOrEqual(Date.now());
    expect(schedule.mock.calls[1]?.[2]).toBe(4);
  });

  it.each(['sample', 'none'] as const)('sends the selected test salutation (%s)', async variant => {
    const { api, fixture, el } = await render(ID, EDITOR);
    const sendTest = api.sendTest.bind(api);
    const send = jest.spyOn(api, 'sendTest');
    await press(fixture, el, 'Send test');
    const dialog = find<HTMLElement>(el, 'dialog[open]');
    expect(button(dialog, 'With name').getAttribute('aria-pressed')).toBe('true');
    const label = variant === 'sample' ? 'With name' : 'Without name';
    await press(fixture, el, label);
    expect(button(dialog, label).getAttribute('aria-pressed')).toBe('true');
    expect(button(dialog, 'Send test').disabled).toBe(true);
    find<HTMLInputElement>(dialog, 'bx-checkbox input').click();
    await settle(fixture);
    const pending = new Subject<void>();
    send.mockImplementation((...args) => sendTest(...args).pipe(delayWhen(() => pending)));
    await press(fixture, el, 'Send test');
    expect(send).toHaveBeenCalledWith(ID, 'en', ['office@example.invalid'], variant);
    expect(button(dialog, 'With name').disabled).toBe(true);
    expect(button(dialog, 'Without name').disabled).toBe(true);
    pending.next();
    pending.complete();
    await settle(fixture);
    expect(openDialogs(fixture)).toHaveLength(0);
  });

  it('keeps the test dialog open on 429 and reports the wait without a success toast', async () => {
    const api = new FakeNewsletterCampaignsApi();
    jest
      .spyOn(api, 'sendTest')
      .mockReturnValue(throwError(() => new ApiError(429, { retryAfter: 90 })));
    const { fixture, el } = await render(ID, EDITOR, api);
    await press(fixture, el, 'Send test');
    find<HTMLInputElement>(el, 'bx-dialog bx-checkbox input').click();
    await settle(fixture);
    await press(fixture, el, 'Send test');
    expect(openDialogs(fixture)).toHaveLength(1);
    expect(el.querySelector('bx-rate-limit-notice')).not.toBeNull();
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
  });

  it('asks before saving a scheduled campaign and keeps its schedule on dismissal', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const base = await firstValueFrom(api.get(ID));
    jest
      .spyOn(api, 'get')
      .mockReturnValue(of({ ...base, status: 'scheduled', scheduledAt: '2099-12-01T09:30:00Z' }));
    const update = jest.spyOn(api, 'update');
    const { fixture, el } = await render(ID, ADMIN, api);
    await type(fixture, el, 'input[name="name"]', 'Changed');
    await press(fixture, el, 'Save');
    expect(update).not.toHaveBeenCalled();
    await press(fixture, el, 'Keep the schedule');
    expect(update).not.toHaveBeenCalled();
    await press(fixture, el, 'Save');
    await press(fixture, el, 'Save and cancel the schedule');
    expect(update).toHaveBeenCalledTimes(1);
    expect(el.querySelector('#campaign-status')?.parentElement?.textContent).toContain('Draft');
  });

  it('says in the question about the schedule what became of the save, and asks it again on "Retry save"', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const base = await firstValueFrom(api.get(ID));
    jest
      .spyOn(api, 'get')
      .mockReturnValue(of({ ...base, status: 'scheduled', scheduledAt: '2099-12-01T09:30:00Z' }));
    const save = jest
      .spyOn(api, 'update')
      .mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })))
      .mockReturnValueOnce(throwError(() => new ApiError(502)));
    const { fixture, el } = await render(ID, ADMIN, api);
    await type(fixture, el, 'input[name="name"]', 'Changed');
    await press(fixture, el, 'Save');
    const question = find(el, 'dialog[open]');
    await press(fixture, el, 'Save and cancel the schedule');
    await settleAlerts(fixture);
    expect(Array.from(el.querySelectorAll('bx-alert .text'), plainText)).toEqual([
      'Please try again in 2 minutes, 5 seconds.',
    ]);
    expect(question.querySelector('bx-rate-limit-notice')).not.toBeNull();
    await press(fixture, el, 'Save and cancel the schedule');
    expect(question.textContent).toContain('The save outcome is unknown.');
    expect(el.querySelector('bx-rate-limit-notice')).toBeNull();
    await press(fixture, el, 'Keep the schedule');
    await press(fixture, el, 'Retry save');
    expect(save).toHaveBeenCalledTimes(2);
    expect(openDialogs(fixture)).toHaveLength(1);
  });

  it('pauses immediately, asks before resume and cancel, and keeps a failed resume open', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const base = await firstValueFrom(api.get(ID));
    jest.spyOn(api, 'get').mockReturnValue(of({ ...base, status: 'sending' }));
    const pause = jest.spyOn(api, 'pause').mockReturnValue(of({ ...base, status: 'paused' }));
    const resume = jest
      .spyOn(api, 'resume')
      .mockReturnValueOnce(
        throwError(
          () => new ApiError(409, { violations: [{ field: 'status', code: 'newsletter_held' }] }),
        ),
      )
      .mockReturnValue(of({ ...base, status: 'sending' }));
    const cancel = jest.spyOn(api, 'cancel').mockReturnValue(of({ ...base, status: 'cancelled' }));
    const { fixture, el } = await render(ID, ADMIN, api);
    await press(fixture, el, 'Pause');
    expect(pause).toHaveBeenCalledWith(ID);
    await press(fixture, el, 'Resume');
    expect(resume).not.toHaveBeenCalled();
    await press(fixture, el, 'Resume sending');
    expect(openDialogs(fixture)).toHaveLength(1);
    await press(fixture, el, 'Resume sending');
    await press(fixture, el, 'Cancel campaign');
    expect(cancel).not.toHaveBeenCalled();
    await press(fixture, el, 'Cancel the campaign');
    expect(cancel).toHaveBeenCalledWith(ID);
    expect(openDialogs(fixture)).toHaveLength(0);
  });

  it('opens the first language of the site in an English administration (issue 3053)', () =>
    onGermanSite(async () => {
      const { el } = await render('new', FAKE_ADMIN.permissions);
      expect(languageTabs(el)).toEqual({ names: ['Deutsch', 'English'], open: 'Deutsch' });
    }));

  async function campaignApi(selected = 240) {
    const api = new FakeNewsletterCampaignsApi();
    const base = await firstValueFrom(api.get(ID));
    const campaign = {
      ...base,
      counters: {
        selected,
        queued: 0,
        sending: 0,
        accepted: 30,
        failed: 210,
        unknown: 0,
        suppressed: 7,
        skipped: 2,
      },
    };
    jest.spyOn(api, 'get').mockReturnValue(of(campaign));
    return { api, campaign };
  }
  const inspection = (fixture: ComponentFixture<unknown>): CampaignRecipients =>
    fixture.debugElement.query(By.directive(CampaignRecipients))
      .componentInstance as CampaignRecipients;
  const oneRecipient = (query: CampaignRecipientQuery) => {
    const result = fakeRecipientRead(query, FAKE_ADMIN);
    return { ...result, items: result.items.slice(0, 1), total: 1, page: 1, pages: 1 };
  };
  const closeInspection = (fixture: ComponentFixture<unknown>): void => {
    const dialog = fixture.debugElement
      .queryAll(By.directive(Dialog))
      .map(row => row.componentInstance as Dialog)
      .find(row => row.heading() === 'Campaign recipients');
    dialog?.open.set(false);
  };

  it('explains erased recipients while keeping delivery totals and hides the note at zero', async () => {
    const { api, campaign } = await campaignApi(5);
    const get = jest.spyOn(api, 'get').mockReturnValue(
      of({
        ...campaign,
        counters: { ...campaign.counters, accepted: 5, failed: 0, erased: 1 },
      }),
    );
    const { fixture, el } = await render(ID, ADMIN, api);
    expect(el.textContent).toContain('Recipients erased since then: 1.');
    expect(el.querySelector('.counters')?.textContent).toMatch(
      /Recipients\s*5\s*Waiting\s*0\s*Sent\s*5/,
    );
    get.mockReturnValue(
      of({ ...campaign, counters: { ...campaign.counters, accepted: 5, failed: 0 } }),
    );
    inspection(fixture).changed.emit();
    await settle(fixture);
    expect(el.textContent).not.toContain('Recipients erased since then');
  });

  it('keeps the erasure notice visible after the sole recipient of a cancelled campaign is erased', async () => {
    const { api, campaign } = await campaignApi(0);
    jest.spyOn(api, 'get').mockReturnValue(
      of({
        ...campaign,
        status: 'cancelled',
        counters: {
          ...campaign.counters,
          accepted: 0,
          failed: 0,
          suppressed: 0,
          skipped: 0,
          erased: 1,
        },
      }),
    );
    const { el } = await render(ID, ADMIN, api);
    expect(el.querySelector('.counters')).toBeNull();
    expect(el.textContent).toContain('Recipients erased since then: 1.');
  });

  it.each([true, false])(
    'uses one all/failed inspection with independent subscriber rights (%s), no legacy request and rows beyond 200',
    async canRead => {
      const { api } = await campaignApi();
      const get = jest.spyOn(api, 'get');
      const { fixture, el, inspect, rights, router } = await render(
        ID,
        canRead ? ADMIN : ADMIN.filter(a => a !== 'newsletter.subscribers.read'),
        api,
      );
      const instance = inspection(fixture);
      expect(el.querySelectorAll('bx-campaign-recipients')).toHaveLength(1);
      const status = el.querySelector('[aria-labelledby="campaign-status"] bx-badge');
      expect(status?.textContent).toContain('Partly sent');
      expect(status?.getAttribute('data-tone')).toBe('warning');
      expect(instance.open()).toBe(false);
      expect(inspect).not.toHaveBeenCalled();
      const opener = button(el, 'View recipients');
      opener.focus();
      opener.click();
      await settle(fixture);
      expect(inspect).toHaveBeenLastCalledWith(
        expect.objectContaining({
          entry: 'campaign',
          campaignId: ID,
          page: 1,
          size: 25,
          sending: '',
        }),
      );
      expect(el.querySelector('bx-campaign-recipients bx-search-field') !== null).toBe(canRead);
      expect(el.querySelector('bx-campaign-recipients tbody a') !== null).toBe(canRead);
      expect(
        el.querySelector('bx-campaign-recipients tbody')?.textContent?.includes('@example.org'),
      ).toBe(canRead);
      expect(instance.aggregate()).toMatchObject({
        selected: 240,
        accepted: 30,
        failed: 210,
        skipped: 2,
      });
      closeInspection(fixture);
      await settle(fixture);
      expect(document.activeElement).toBe(opener);
      await press(fixture, el, 'Show failed mails');
      expect(inspection(fixture)).toBe(instance);
      expect(inspect).toHaveBeenLastCalledWith(
        expect.objectContaining({ sending: 'failed', page: 1 }),
      );
      const footer = fixture.debugElement.query(By.directive(Pagination))
        .componentInstance as Pagination;
      footer.paginationChange.emit({ page: 9, size: 25 });
      await settle(fixture);
      expect(footer.total()).toBe(210);
      expect(el.querySelector('bx-campaign-recipients tbody')?.textContent).toContain(
        canRead ? 'recipient.200@example.org' : 'Subscriber',
      );
      expect(inspect).toHaveBeenLastCalledWith(expect.objectContaining({ page: 9 }));
      expect(router.url).toBe('/newsletter/campaigns/' + ID);
      expect(get).toHaveBeenCalledTimes(1);
      expect('failures' in api).toBe(false);
      find(el, 'bx-campaign-recipients bx-dialog:first-child dialog').dispatchEvent(
        new Event('cancel', { cancelable: true }),
      );
      await settle(fixture);
      expect(document.activeElement).toBe(button(el, 'Show failed mails'));
      await press(fixture, el, 'View recipients');
      rights.set(['newsletter.campaigns.read', 'newsletter.subscribers.read']);
      await settle(fixture);
      expect(el.querySelector('bx-campaign-recipients tbody')).toBeNull();
      expect(el.textContent).not.toContain('View recipients');
    },
  );

  it('opens immediately while evidence is pending, refreshes counters without losing unsaved edits and falls back to its heading', async () => {
    const { api, campaign } = await campaignApi();
    const { fixture, el, inspect } = await render(ID, ADMIN, api);
    const pending = new Subject<ReturnType<typeof fakeRecipientRead>>();
    inspect.mockReturnValue(pending);
    button(el, 'View recipients').click();
    fixture.detectChanges();
    TestBed.tick();
    await frame();
    expect(inspection(fixture).open()).toBe(true);
    expect(el.querySelector('bx-campaign-recipients bx-skeleton')).not.toBeNull();
    pending.next(
      oneRecipient({
        entry: 'campaign',
        campaignId: ID,
        page: 1,
        size: 25,
        sending: '',
        report: '',
      }),
    );
    pending.complete();
    await settle(fixture);
    await type(fixture, el, 'input[name="name"]', 'Unsaved campaign');
    jest.spyOn(api, 'get').mockReturnValue(
      of({
        ...campaign,
        counters: { ...campaign.counters, selected: 0, accepted: 32, failed: 208 },
      }),
    );
    inspection(fixture).changed.emit();
    await settle(fixture);
    expect(find<HTMLInputElement>(el, 'input[name="name"]').value).toBe('Unsaved campaign');
    expect(el.querySelector('.counters')).toBeNull();
    expect(inspection(fixture).aggregate()).toMatchObject({
      selected: 0,
      accepted: 32,
      failed: 208,
    });
    closeInspection(fixture);
    await settle(fixture);
    expect(document.activeElement).toBe(el.querySelector('#campaign-status'));
    const leave = inspection(fixture).inspectionToRestore();
    expect(leave).toBeNull();
  });

  it.each(['zero', 'send', 'module'] as const)(
    'removes unavailable campaign openers (%s)',
    async mode => {
      const { api } = await campaignApi(mode === 'zero' ? 0 : 240);
      const { fixture, el, inspect } = await render(ID, mode === 'send' ? EDITOR : ADMIN, api);
      if (mode === 'module') {
        inspect.mockImplementation(query => of(oneRecipient(query)));
        button(el, 'View recipients').click();
        await settle(fixture);
        TestBed.inject(ModuleState).adopt([]);
        await settle(fixture);
        expect(el.querySelector('bx-campaign-recipients tbody')).toBeNull();
      } else expect(inspect).not.toHaveBeenCalled();
      expect(el.textContent).not.toContain('View recipients');
      expect(el.textContent).not.toContain('Show failed mails');
    },
  );

  it.each(['same', 'account', 'session', 'permission'] as const)(
    'restores subscriber return with local state only under the current %s authorization',
    async mode => {
      // The guard journey below covers parent routing and focus; this unit needs no editor or table.
      TestBed.overrideComponent(CampaignRecipients, { set: { template: '', imports: [] } });
      const { inspect, account, generation, rights } = configure(ADMIN);
      const fixture = TestBed.createComponent(CampaignRecipients);
      fixture.componentRef.setInput('entry', 'campaign');
      fixture.componentRef.setInput('campaignId', ID);
      const adapter = TestBed.inject(CampaignRecipientsApi);
      const location = TestBed.inject(Location);
      const path = '/newsletter/campaigns/' + ID + '?page=3&size=20#campaign';
      const query = {
        entry: 'campaign',
        campaignId: ID,
        page: 5,
        size: 50,
        sending: 'failed',
        report: 'none',
        search: 'recipient.',
      } as const;
      location.go(path, '', {
        navigationId: 17,
        [INSPECTION_STATE]: {
          ...query,
          accountId: account(),
          sessionKey: adapter.access('campaign', ID).sessionKey,
        },
      });
      if (mode === 'account') account.set('another-account');
      if (mode === 'session') generation.update(value => value + 1);
      if (mode === 'permission') rights.set(EDITOR);
      const dialog = fixture.componentInstance;
      expect(dialog.inspectionToRestore()).toEqual(
        mode === 'same' ? { entry: 'campaign', campaignId: ID } : null,
      );
      expect(dialog.restoreInspection()).toBe(mode === 'same');
      await fixture.whenStable();
      expect(location.path(true)).toBe(path);
      expect(dialog.open()).toBe(mode === 'same');
      if (mode === 'same') {
        expect(inspect).toHaveBeenCalledTimes(1);
        expect(inspect).toHaveBeenLastCalledWith({
          ...query,
          authorization: adapter.access('campaign', ID),
        });
      } else expect(inspect).not.toHaveBeenCalled();
    },
  );

  it('keeps the leave guard above inspection, preserves cancelled navigation and restores after accepted navigation', async () => {
    const { api } = await campaignApi();
    const context = '?page=3&size=20#campaign';
    const { fixture, el, router, inspect } = await render(
      ID,
      ADMIN,
      api,
      undefined,
      undefined,
      context,
    );
    // Only one subscriber is needed for the parent guard/focus flow; paging beyond 200 is covered above.
    inspect.mockImplementation(query => of(oneRecipient(query)));
    const navigation = () =>
      firstValueFrom(
        router.events.pipe(
          filter(event => event instanceof NavigationCancel || event instanceof NavigationEnd),
        ),
      );
    router.setUpLocationChangeListener();
    await type(fixture, el, 'input[name="name"]', 'Unsaved campaign');
    await press(fixture, el, 'View recipients');
    const link = find<HTMLAnchorElement>(el, 'bx-campaign-recipients tbody a');
    link.focus();
    link.click();
    fixture.detectChanges();
    TestBed.tick();
    await frame();
    fixture.detectChanges();
    expect(openDialogs(fixture).map(row => (row.componentInstance as Dialog).heading())).toEqual([
      'Campaign recipients',
      'Discard unsaved changes?',
    ]);
    const cancelled = navigation();
    button(el, 'Keep editing').click();
    await expect(cancelled).resolves.toBeInstanceOf(NavigationCancel);
    await settle(fixture);
    expect(router.url).toBe('/newsletter/campaigns/' + ID + context);
    expect(inspection(fixture).open()).toBe(true);
    expect(document.activeElement).toBe(link);
    expect(find<HTMLInputElement>(el, 'input[name="name"]').value).toBe('Unsaved campaign');
    link.click();
    fixture.detectChanges();
    TestBed.tick();
    await frame();
    fixture.detectChanges();
    const accepted = navigation();
    button(el, 'Discard changes').click();
    await expect(accepted).resolves.toBeInstanceOf(NavigationEnd);
    await settle(fixture);
    expect(router.url).toContain('/newsletter/subscribers/');
    const returned = navigation();
    TestBed.inject(Location).back();
    await expect(returned).resolves.toBeInstanceOf(NavigationEnd);
    await settle(fixture);
    expect(router.url).toBe('/newsletter/campaigns/' + ID + context);
    expect(inspection(fixture).open()).toBe(true);
  });

  it('still renders the send dialog when the lists and the site settings fail to load', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const base = await firstValueFrom(api.get(ID));
    jest.spyOn(api, 'get').mockReturnValue(of({ ...base, tested: true }));
    const lists = new FakeNewsletterListsApi();
    jest.spyOn(lists, 'overview').mockReturnValue(throwError(() => new ApiError(500)));
    const { fixture, el } = await render(
      ID,
      ADMIN,
      api,
      lists,
      throwError(() => new ApiError(502)),
    );
    await press(fixture, el, 'Send or schedule');
    const dialog = el.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('Every confirmed subscriber');
    expect(dialog?.textContent).toContain('Duration');
    expect(dialog?.textContent).toContain('Whoever unsubscribes');
  });

  it('shows a past time once, at its field, and clears it on Cancel', async () => {
    const api = new FakeNewsletterCampaignsApi();
    const base = await firstValueFrom(api.get(ID));
    jest.spyOn(api, 'get').mockReturnValue(of({ ...base, tested: true }));
    const { fixture, el } = await render(ID, ADMIN, api);
    await press(fixture, el, 'Send or schedule');
    await type(fixture, el, 'input[name="when"]', '2020-01-01T10:00');
    await press(fixture, el, 'Send to 3 subscribers');
    const text = 'Choose a time that exists and is not in the past.';
    expect(el.querySelector('dialog[open]')?.textContent?.split(text).length).toBe(2);
    await press(fixture, el, 'Cancel');
    expect(el.textContent).not.toContain(text);
  });

  it('keeps rejected text, opens its language and associates the safe error with its field', async () => {
    const api = new FakeNewsletterCampaignsApi();
    jest.spyOn(api, 'update').mockReturnValue(
      throwError(
        () =>
          new ApiError(422, {
            violations: [{ field: 'content.en.body', code: 'placeholder' }],
          }),
      ),
    );
    const { fixture, el } = await render(ID, EDITOR, api);
    await type(fixture, el, 'bx-markdown-editor textarea', 'Hi {{name}}');
    await press(fixture, el, 'Save');
    expect(el.textContent).toContain('Inbox preview text cannot contain placeholders.');
    expect(el.textContent).toContain('unknown placeholders stay literal.');
    expect(find<HTMLTextAreaElement>(el, 'bx-markdown-editor textarea').value).toBe('Hi {{name}}');
    expect(el.querySelector('bx-markdown-editor textarea')?.getAttribute('aria-invalid')).toBe(
      'true',
    );
  });

  it.each(SUPPORTED_LOCALES)(
    'renders literal salutation guidance and errors in %s',
    async locale => {
      const api = new FakeNewsletterCampaignsApi();
      jest.spyOn(api, 'update').mockReturnValue(
        throwError(
          () =>
            new ApiError(422, {
              violations: [{ field: 'content.en.body', code: 'placeholder' }],
            }),
        ),
      );
      const { fixture, el } = await render(ID, EDITOR, api);
      await type(fixture, el, 'bx-markdown-editor textarea', 'Hello {{name}}');
      await press(fixture, el, 'Save');
      await TestBed.inject(AdminLanguage).choose(locale);
      await settle(fixture);
      const hint = el.querySelector('bx-markdown-editor .hint')?.textContent ?? '';
      const error =
        el.querySelector('bx-markdown-editor')?.closest('bx-form-field')?.querySelector('.error')
          ?.textContent ?? '';
      for (const text of [hint, error]) {
        for (const token of [
          '{{name}}',
          '{{name|dear reader}}',
          '{{unsubscribeUrl}}',
          '{{preferencesUrl}}',
        ]) {
          expect(text).toContain(token);
          expect(text.replaceAll(token, '')).not.toContain(token.slice(1, -1));
        }
        expect(text).not.toContain('campaignName');
      }
      expect(find<HTMLTextAreaElement>(el, 'bx-markdown-editor textarea').value).toBe(
        'Hello {{name}}',
      );
    },
  );

  it('renders the existing real-mail preview with an empty sandbox', async () => {
    const { fixture, el } = await render(ID, EDITOR);
    await press(fixture, el, 'Preview');
    expect(el.querySelector('iframe')?.getAttribute('sandbox')).toBe('');
    expect(el.querySelector('.inbox-line strong')?.textContent).toBe('Autumn news');
  });

  it.each(['draft', 'scheduled', 'sending', 'paused', 'sent', 'cancelled'] as const)(
    'shows editorial no recipients, counters or sending controls in %s, including test feedback',
    async status => {
      const api = new FakeNewsletterCampaignsApi();
      const base = await firstValueFrom(api.get(ID));
      jest.spyOn(api, 'get').mockReturnValue(
        of({
          ...base,
          status,
          expectedRecipients: 98765,
          counters: {
            selected: 98765,
            accepted: 54321,
            queued: 0,
            sending: 0,
            failed: 0,
            unknown: 0,
            suppressed: 0,
            skipped: 0,
          },
        }),
      );
      const overview = jest.spyOn(new FakeNewsletterListsApi(), 'overview');
      const { fixture, el } = await render(ID, EDITOR, api, {
        overview,
      } as unknown as NewsletterListsApi);
      expect(overview).not.toHaveBeenCalled();
      expect(el.querySelector('.target')).toBeNull();
      expect(el.querySelector('.counters')).toBeNull();
      expect(el.textContent).not.toMatch(
        /98765|54321|Send or schedule|Cancel campaign|Insert image|Link document/,
      );
      expect(el.querySelector('bx-media-picker')).toBeNull();
      if (status === 'draft') {
        await press(fixture, el, 'Send test');
        find<HTMLInputElement>(el, 'bx-dialog bx-checkbox input').click();
        await settle(fixture);
        await press(fixture, el, 'Send test');
        expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('Test message queued.');
      }
    },
  );
});

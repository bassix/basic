import { DOCUMENT, Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks } from '@angular/common/testing';
import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import {
  ApiError,
  CALLER_HANDLES_FORBIDDEN,
  HttpMailDeliverabilityApi,
  MailDeliverabilityApi,
  type MailSuppressionList,
  ModuleState,
  OutboxApi,
  type OutboxPage,
} from '@basic/api';
import { FakeMailDeliverabilityApi } from '@basic/api/fake';
import { Pagination, Table } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { AdminListPreferences, standardListProfile } from '@basic/features/admin-layout';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of, Subject, throwError } from 'rxjs';

import { frame, settleAlerts } from '../../../testing/dom';

import { AdminMailDeliverability } from './mail-deliverability';

describe('AdminMailDeliverability', () => {
  const list = jest.fn(() =>
    of<OutboxPage>({
      items: [],
      total: 0,
      page: 1,
      pages: 0,
      kinds: ['password-reset'],
      kindGroups: { contact: ['contact-reply'], comments: ['comment-notification'] },
    }),
  );
  beforeEach(() => {
    list.mockClear();
  });
  const account = signal({ id: 'one' });
  beforeEach(() => account.set({ id: 'one' }));
  afterEach(() => jest.restoreAllMocks());
  it('keeps a refused HTTP lift with its caller so the bulk result can report the skipped row', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.runInInjectionContext(() => new HttpMailDeliverabilityApi());
    const http = TestBed.inject(HttpTestingController);
    const refused = jest.fn();
    api.lift('visible-id').subscribe({ error: refused });
    const request = http.expectOne('/api/admin/mail/suppressions/visible-id');
    expect(request.request.method).toBe('DELETE');
    expect(request.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    request.flush(null, { status: 403, statusText: 'Forbidden' });
    expect(refused).toHaveBeenCalledWith(new ApiError(403));
    http.verify();
  });
  async function render(
    newsletter = true,
    configure: (api: MailDeliverabilityApi) => void = () => undefined,
    url = '/?page=1&size=25',
    write = true,
    can = (_permission: string): boolean => write,
  ) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideLocationMocks(),
        { provide: OutboxApi, useValue: { list } },
        { provide: MailDeliverabilityApi, useClass: FakeMailDeliverabilityApi },
        { provide: AdminSession, useValue: { can, me: account } },
        provideTransloco({
          config: {
            availableLangs: [...SUPPORTED_LOCALES],
            defaultLang: 'en',
            reRenderOnLangChange: true,
          },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    const navigate = jest.spyOn(router, 'navigate');
    const storage = TestBed.inject(DOCUMENT).defaultView?.localStorage;
    storage?.clear();
    configure(TestBed.inject(MailDeliverabilityApi));
    TestBed.inject(ModuleState).adopt(newsletter ? ['newsletter'] : []);
    await TestBed.inject(AdminLanguage).choose('en');
    const fixture: ComponentFixture<AdminMailDeliverability> =
      TestBed.createComponent(AdminMailDeliverability);
    await settle(fixture);
    for (const dialog of (fixture.nativeElement as HTMLElement).querySelectorAll('dialog')) {
      dialog.showModal = jest.fn(() => dialog.setAttribute('open', ''));
      dialog.close = jest.fn(() => {
        dialog.removeAttribute('open');
        dialog.dispatchEvent(new Event('close'));
      });
    }
    return { fixture, root: fixture.nativeElement as HTMLElement, router, navigate };
  }

  async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
    fixture.detectChanges();
    // Pending Subjects deliberately keep the resource loading; render without awaiting their completion.
    await frame();
    await settleAlerts(fixture);
  }

  function table(fixture: ComponentFixture<unknown>): Table {
    return fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
  }

  const entries = ['a', 'b', 'c', 'd'].map(id => ({
    id,
    address: id === 'a' ? null : `${id}@example.invalid`,
    reason: 'hard_bounce',
    statusCode: '5.1.1',
    createdAt: '2031-03-04T10:00:00Z',
  }));

  it('groups only authorized kinds under translated module names even for inactive modules', async () => {
    const { fixture, root } = await render(false);
    const groups = () =>
      Array.from(root.querySelectorAll('[aria-labelledby="kinds-title"] li'), row => [
        row.querySelector('strong')?.textContent?.trim(),
        row.querySelector('span')?.textContent?.trim(),
      ]);
    expect(groups()).toEqual([
      ['Contact', 'Contact reply'],
      ['Comments', 'Comment notification'],
    ]);
    expect(root.textContent).not.toContain('Password reset');
    await TestBed.inject(AdminLanguage).choose('de');
    await settle(fixture);
    expect(groups()).toEqual([
      ['Kontakt', 'Kontaktantwort'],
      ['Kommentare', 'Kommentarbenachrichtigung'],
    ]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('never falls back to the flat catalogue when no groups are visible', async () => {
    list.mockReturnValueOnce(
      of({ items: [], total: 0, page: 1, pages: 0, kinds: ['password-reset'] }),
    );
    const { root } = await render();
    expect(root.querySelector('bx-section-nav')?.textContent).toContain('Mail types by module');
    expect(root.textContent).toContain('No mail types are available.');
    expect(root.textContent).not.toContain('Password reset');
  });

  it('does not request the outbox for an account reader without outbox access', async () => {
    const { root } = await render(
      true,
      undefined,
      undefined,
      false,
      key => key === 'mail.accounts.read',
    );
    expect(list).not.toHaveBeenCalled();
    expect(root.querySelector('#kinds-title')).toBeNull();
    expect(root.querySelector('#blocked-title')).not.toBeNull();
  });

  it('keeps diagnostics available when groups fail and retries independently', async () => {
    list.mockReturnValueOnce(throwError(() => new ApiError(503)));
    const { fixture, root } = await render();
    expect(root.querySelector('#diagnostics-title')).not.toBeNull();
    root
      .querySelector<HTMLButtonElement>('[aria-labelledby="kinds-title"] [role=alert] button')
      ?.click();
    await settle(fixture);
    expect(list).toHaveBeenCalledTimes(2);
    expect(root.textContent).toContain('Contact reply');
  });

  it('states no number of blocked addresses before it knows one', async () => {
    const answer = new Subject<never>();
    const { fixture, root } = await render(true, api =>
      jest.spyOn(api, 'suppressions').mockReturnValue(answer),
    );
    const total = (): string | undefined => root.querySelector('.total')?.textContent?.trim();
    expect(total()).toBe('');
    answer.error(new ApiError(503));
    await settle(fixture);
    expect(root.textContent).toContain('could not be loaded');
    expect(total()).toBe('');
  });

  it('invalidates pending consent through history and permission changes without writing', async () => {
    const { fixture, root, router } = await render(true, api => Reflect.set(api, 'items', entries));
    const lift = jest.spyOn(TestBed.inject(MailDeliverabilityApi), 'lift');
    router.setUpLocationChangeListener();
    await router.navigateByUrl('/?page=1&size=50');
    await settle(fixture);
    const prepare = async (): Promise<void> => {
      table(fixture).selectedIdsChange.emit(['d', 'b']);
      await settle(fixture);
      root.querySelector<HTMLButtonElement>('bx-list-toolbar .action button')?.click();
      await settle(fixture);
      expect(root.querySelector('dialog[open]')).not.toBeNull();
      expect(root.querySelector('dialog[open]')?.textContent).not.toContain(
        'A burst of bounces pauses sending automatically.',
      );
    };
    await prepare();
    TestBed.inject(Location).back();
    await settle(fixture);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(table(fixture).selectedIds()).toEqual([]);
    await prepare();
    jest.spyOn(TestBed.inject(AdminSession), 'can').mockReturnValue(false);
    account.set({ id: 'one' });
    await settle(fixture);
    expect(root.querySelector('dialog[open]')).toBeNull();
    expect(table(fixture).selectable()).toBe(false);
    expect(lift).not.toHaveBeenCalled();
  });

  it('confirms only first/third rows, cancels, prevents double submission and reports named partial outcomes', async () => {
    const pending = new Subject<void>();
    const permitted = signal(true);
    const { fixture, root } = await render(
      true,
      api => {
        Reflect.set(api, 'items', entries);
        jest
          .spyOn(api, 'lift')
          .mockReturnValueOnce(pending)
          .mockReturnValueOnce(throwError(() => new ApiError(0)));
      },
      '/?page=1&size=25',
      true,
      () => permitted(),
    );
    const api = TestBed.inject(MailDeliverabilityApi);
    const reload = jest.spyOn(api, 'suppressions');
    const resume = jest.spyOn(api, 'resumeNewsletter');
    table(fixture).selectedIdsChange.emit(['d', 'b', 'off-page']);
    await settle(fixture);
    expect(root.querySelector<HTMLInputElement>('thead input')?.indeterminate).toBe(true);
    expect(table(fixture).selectedIds()).toEqual(['d', 'b']);
    const action = root.querySelector<HTMLButtonElement>('bx-list-toolbar .action button');
    action?.focus();
    action?.click();
    await settle(fixture);
    expect(api.lift).not.toHaveBeenCalled();
    expect(root.querySelector('dialog[open]')?.textContent).toContain(
      'Apply "Lift block" to 2 selected items?',
    );
    root
      .querySelector<HTMLButtonElement>('dialog[open] bx-button[data-variant=secondary] button')
      ?.click();
    await settle(fixture);
    expect(api.lift).not.toHaveBeenCalled();
    action?.click();
    await settle(fixture);
    const confirm = root.querySelector<HTMLButtonElement>(
      'dialog[open] bx-button[data-variant=primary] button',
    );
    confirm?.click();
    confirm?.click();
    await settle(fixture);
    expect(api.lift).toHaveBeenCalledTimes(1);
    const resumeButton = root.querySelector<HTMLButtonElement>(
      'bx-alert[tone=warning] bx-button button',
    );
    expect(resumeButton?.disabled).toBe(true);
    resumeButton?.click();
    expect(resume).not.toHaveBeenCalled();
    expect(root.querySelector('input[data-select-all]')).toBe(
      TestBed.inject(DOCUMENT).activeElement,
    );
    root.querySelector<HTMLInputElement>('input[data-select-all]')?.click();
    await settle(fixture);
    expect(root.querySelector<HTMLInputElement>('input[data-select-all]')?.checked).toBe(false);
    pending.next();
    pending.complete();
    await settle(fixture);
    await settle(fixture);
    expect(jest.mocked(api.lift).mock.calls).toEqual([['d'], ['b']]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(table(fixture).selectedIds()).toEqual([]);
    expect(root.querySelector('bx-list-report')?.textContent).toContain(
      '1 block lifted, 1 unknown.',
    );
    expect(root.querySelector('bx-list-report')?.textContent).toContain('b@example.invalid');
    expect(resume).not.toHaveBeenCalled();
    expect(root.textContent).toContain('Newsletter sending is held');
    jest.spyOn(api, 'suppressions').mockReturnValue(throwError(() => new ApiError(403)));
    permitted.set(false);
    await settle(fixture);
    expect(root.querySelector('bx-list-report')).toBeNull();
    expect(root.textContent).not.toContain('b@example.invalid');
  });

  it.each([403, 404, 409, 429])(
    'counts a denied or stale row (%s) separately and uses the erased label',
    async status => {
      const { fixture, root } = await render(true, api => {
        Reflect.set(api, 'items', entries);
        jest.spyOn(api, 'lift').mockReturnValue(throwError(() => new ApiError(status)));
      });
      table(fixture).selectedIdsChange.emit(['a']);
      await settle(fixture);
      root.querySelector<HTMLButtonElement>('bx-list-toolbar .action button')?.click();
      await settle(fixture);
      root
        .querySelector<HTMLButtonElement>('dialog[open] bx-button[data-variant=primary] button')
        ?.click();
      await settle(fixture);
      await settle(fixture);
      const message = root.querySelector('bx-list-report')?.textContent;
      expect(message).toContain(
        status === 429 ? 'Nothing changed: 1 failed.' : 'Nothing changed: 1 skipped.',
      );
      expect(message).toContain('Erased address');
      expect(root.querySelector('bx-list-report li')?.textContent).toContain(
        status === 403
          ? 'Missing permission.'
          : status === 404
            ? 'This item no longer exists.'
            : status === 409
              ? 'Version or state conflict.'
              : 'The request was refused.',
      );
      expect(message).not.toContain('anonymized:');
    },
  );

  it.each(['page', 'size', 'account', 'session', 'read permission', 'write permission'])(
    'clears selection on %s changes and retains feedback only within the authorization boundary',
    async change => {
      const pending = new Subject<void>();
      const readable = signal(true);
      const writable = signal(true);
      const { fixture, root, router } = await render(
        true,
        api => {
          Reflect.set(api, 'items', entries);
          jest.spyOn(api, 'lift').mockReturnValue(pending);
        },
        '/?page=1&size=25',
        true,
        permission => (permission === 'mail.accounts.read' ? readable() : writable()),
      );
      root.querySelector<HTMLInputElement>('input[data-select-all]')?.click();
      await settle(fixture);
      expect(table(fixture).selectedIds()).toEqual(['d', 'c', 'b', 'a']);
      root.querySelector<HTMLButtonElement>('bx-list-toolbar .action button')?.click();
      await settle(fixture);
      root
        .querySelector<HTMLButtonElement>('dialog[open] bx-button[data-variant=primary] button')
        ?.click();
      await settle(fixture);
      const denied = !['page', 'size'].includes(change);
      if (denied) {
        if (change === 'write permission') writable.set(false);
        else readable.set(false);
        jest
          .spyOn(TestBed.inject(MailDeliverabilityApi), 'suppressions')
          .mockReturnValue(throwError(() => new ApiError(403)));
        // Replacing the same account also models a restored session with revoked access.
        if (change === 'account' || change === 'session') {
          account.set({ id: change === 'account' ? 'two' : 'one' });
        }
      } else {
        await router.navigateByUrl(change === 'page' ? '/?page=2&size=25' : '/?page=1&size=50');
      }
      await settle(fixture);
      if (denied) expect(root.textContent).not.toContain('b@example.invalid');
      pending.next();
      pending.complete();
      await settle(fixture);
      expect(TestBed.inject(MailDeliverabilityApi).lift).toHaveBeenCalledTimes(1);
      if (!denied) expect(table(fixture).selectedIds()).toEqual([]);
      expect(root.querySelector('dialog[open]')).toBeNull();
      if (denied) {
        expect(root.querySelector('bx-list-report')).toBeNull();
        for (const address of ['b', 'c', 'd']) {
          expect(root.textContent).not.toContain(`${address}@example.invalid`);
        }
      } else {
        expect(root.querySelector('bx-list-report')?.textContent).toContain(
          '1 block lifted, 3 skipped.',
        );
      }
    },
  );

  it('shows each record with its explanation and the DKIM List-Unsubscribe warning', async () => {
    const { root } = await render();
    const text = root.textContent ?? '';

    expect(text).toContain('example.com');
    expect(text).toContain('An SPF record lists the servers allowed to send for the domain.');
    expect(text).toContain('No DKIM key under this selector.');
    expect(text).toContain('also covers the List-Unsubscribe headers');
    expect(text).toContain('proves neither that mail is DKIM-signed nor that DMARC aligns');
  });

  it('labels known block reasons and falls back for unknown codes in both table and cards', async () => {
    const { root } = await render(true, api => {
      Reflect.set(
        api,
        'items',
        ['hard_bounce', 'manual', 'future_reason', 'constructor'].map(reason => ({
          id: reason,
          address: `${reason}@example.invalid`,
          reason,
          statusCode: '5.1.1',
          createdAt: '2031-03-04T10:00:00Z',
        })),
      );
    });
    for (const view of ['tbody', '.cards']) {
      const cells = root.querySelectorAll(`${view} .reason`);
      expect([...cells].map(cell => cell.textContent)).toEqual([
        'Blocked manually',
        'Permanent delivery failure',
        'No further reason was recorded.',
        'No further reason was recorded.',
      ]);
      expect(root.querySelectorAll(`${view} .address`)).toHaveLength(4);
    }
    expect(root.textContent).not.toContain('mail.deliverability.suppressions.reasonCode.');
  });

  it('fits the suppression table beside section navigation and reserves the lift action', async () => {
    const { root } = await render();
    const table = root.querySelector<HTMLElement>('bx-table');
    // 60rem form minus navigation, gap and card padding leaves 42rem.
    expect(table?.style.getPropertyValue('--bx-table-min')).toBe('39rem');
    expect(table?.querySelectorAll('thead th[data-wide]')).toHaveLength(3);
    const action = table?.querySelector('thead th[data-type="action"]');
    expect(action?.hasAttribute('data-wide')).toBe(false);
  });

  it('names the address and waits for confirmation before lifting a block', async () => {
    const { fixture, root } = await render();
    const liftRequest = jest.spyOn(TestBed.inject(MailDeliverabilityApi), 'lift');

    expect(root.textContent).toContain('ghost@example.com');
    expect(footer(fixture).size()).toBe(25);
    expect(root.querySelector('bx-pagination nav')).toBeNull();
    const lift = [...root.querySelectorAll<HTMLButtonElement>('bx-table button')].find(button =>
      button.textContent?.includes('Lift block'),
    );
    lift?.click();
    await settle(fixture);
    expect(liftRequest).not.toHaveBeenCalled();
    expect(root.querySelector('dialog[open]')?.textContent).toContain('ghost@example.com');
    root
      .querySelector<HTMLButtonElement>('dialog footer bx-button[data-variant=secondary] button')
      ?.click();
    await settle(fixture);
    expect(liftRequest).not.toHaveBeenCalled();
    lift?.click();
    await settle(fixture);
    root
      .querySelector<HTMLButtonElement>('dialog footer bx-button[data-variant=primary] button')
      ?.click();
    await settle(fixture);
    await settle(fixture);

    expect(liftRequest).toHaveBeenCalledTimes(1);
    expect(root.textContent).not.toContain('ghost@example.com');
    expect(root.textContent).toContain('No address is blocked.');
  });

  it('explains invalid selector configuration and an erased suppression without exposing a hash', async () => {
    const { root, fixture } = await render(true, api => {
      jest.spyOn(api, 'diagnostics').mockReturnValue(
        of({
          domain: 'example.com',
          selector: '',
          checks: [{ name: 'dkim', state: 'syntax_error', code: 'dkim.invalid_selector' }],
          warnings: [],
          note: 'presence_is_no_proof',
        }),
      );
      jest.spyOn(api, 'suppressions').mockReturnValue(
        of({
          items: [
            {
              id: 'erased-id',
              address: null,
              reason: 'hard_bounce',
              statusCode: '5.1.1',
              createdAt: '2031-03-04T10:00:00Z',
            },
          ],
          total: 1,
          page: 1,
          pages: 1,
          size: 25,
          newsletterHeld: false,
        }),
      );
    });
    expect(root.textContent).toContain('MAIL_DKIM_SELECTOR must contain a single DNS label.');
    expect(root.textContent).toContain('Erased address');
    expect(root.textContent).not.toContain('anonymized:');
    expect(root.querySelector('bx-table button')?.textContent).toContain('Lift block');
    root.querySelector<HTMLButtonElement>('bx-table button')?.click();
    await settle(fixture);
    expect(root.querySelector('dialog[open]')?.textContent).toContain('Erased address');
    expect(root.querySelector('dialog')?.textContent).not.toContain('erased-id');
  });

  it('hides the newsletter hold and its resume action while the module is off', async () => {
    const { root } = await render(false);
    expect(root.textContent).not.toContain('Newsletter sending is held');
    expect(root.textContent).not.toContain('Resume newsletter');
    expect(root.textContent).not.toContain('newsletter sending stops');
  });

  it('says beside the blocked addresses that returned mail stops newsletters only', async () => {
    const { root } = await render(true);
    expect(root.textContent).toContain('newsletter sending stops; contact and system mail goes on');
  });

  it('keeps each in-flight lift disabled while another finishes or fails', async () => {
    const first = new Subject<void>();
    const second = new Subject<void>();
    const { root, fixture } = await render(true, api => {
      Reflect.set(
        api,
        'items',
        ['a', 'b'].map(id => ({
          id,
          address: `${id}@example.invalid`,
          reason: 'hard_bounce',
          statusCode: '5.1.1',
          createdAt: '2031-03-04T10:00:00Z',
        })),
      );
      jest.spyOn(api, 'lift').mockImplementation(id => (id === 'b' ? first : second));
    });
    const request = TestBed.inject(MailDeliverabilityApi).lift;
    const buttons = (): HTMLButtonElement[] => [
      ...root.querySelectorAll<HTMLButtonElement>('tbody bx-button button'),
    ];
    expect(buttons()).toHaveLength(2);
    for (const button of buttons()) {
      button.click();
      await settle(fixture);
      const confirm = root.querySelector<HTMLButtonElement>(
        'dialog footer bx-button[data-variant=primary] button',
      );
      expect(confirm).not.toBeNull();
      confirm?.click();
      confirm?.click();
      await settle(fixture);
    }
    expect(request).toHaveBeenNthCalledWith(1, 'b');
    expect(request).toHaveBeenNthCalledWith(2, 'a');
    expect(request).toHaveBeenCalledTimes(2);
    expect(buttons().map(button => button.disabled)).toEqual([true, true]);
    first.error(new Error('private-lift-canary@example.invalid'));
    await settle(fixture);
    expect(buttons().map(button => button.disabled)).toEqual([false, true]);
    expect(root.textContent).toContain('The block could not be lifted.');
    expect(root.textContent).not.toContain('private-lift-canary');
    second.next();
    second.complete();
    await settle(fixture);
    expect(buttons().map(button => button.disabled)).toEqual([false, false]);
  });

  it('keeps rows and hold metadata readable without exposing write actions', async () => {
    const { root } = await render(true, () => undefined, '/?page=1&size=25', false);
    expect(root.textContent).toContain('ghost@example.com');
    expect(root.textContent).toContain('Newsletter sending is held');
    expect(root.querySelectorAll('bx-table button')).toHaveLength(0);
    expect(root.textContent).not.toContain('Resume newsletter');
  });
  function footer(fixture: ComponentFixture<unknown>): Pagination {
    return fixture.debugElement.query(By.directive(Pagination)).componentInstance as Pagination;
  }

  it('browses all server identities beyond 200 with routed links and no local sort, filter or pager', async () => {
    // Keep all 225 identities and real pager navigation; Table's presenter is covered by table.spec.ts.
    TestBed.overrideComponent(Table, { set: { template: '' } });
    const { fixture, root, router } = await render(true, api => {
      Reflect.set(
        api,
        'items',
        Array.from({ length: 225 }, (_, index) => ({
          id: String(index).padStart(3, '0'),
          address: `blocked-${index}@example.invalid`,
          reason: 'hard_bounce',
          statusCode: '5.1.1',
          createdAt: '2031-03-04T10:00:00Z',
        })),
      );
    });
    const seen: string[] = [];
    for (let page = 1; page <= 9; page++) {
      if (page > 1) {
        const next = [...root.querySelectorAll<HTMLAnchorElement>('bx-pagination a')].find(link =>
          link.textContent?.includes('Next'),
        );
        expect(next?.getAttribute('href')).toContain(`page=${page}`);
        next?.click();
        await settle(fixture);
      }
      const table = fixture.debugElement.query(By.directive(Table)).componentInstance as Table;
      seen.push(...table.rows().map(row => String(row['id'])));
      expect([
        table.filterable(),
        table.pageSize(),
        table.columns().some(column => column.sortable),
      ]).toEqual([false, 0, false]);
    }
    expect(router.url).toContain('page=9');
    expect(seen).toEqual(Array.from({ length: 225 }, (_, i) => String(224 - i).padStart(3, '0')));
    expect(footer(fixture).total()).toBe(225);
  });

  it.each([
    ['/?page=2&size=20&other=kept#blocked', 20, 2, 0],
    ['/?page=01&size=all&other=kept#blocked', 50, 1, 1],
    ['/?page=999999&size=25&other=kept#blocked', 25, 100000, 1],
    ['/?other=kept#blocked', 50, 1, 1],
  ])(
    'resolves URL > account/list preference > default and replaces malformed state once: %s',
    async (url, size, page, replacements) => {
      const request = new Subject<MailSuppressionList>();
      let read: jest.SpyInstance | undefined;
      let write: jest.SpyInstance | undefined;
      const { fixture, router, navigate } = await render(
        true,
        api => {
          const prefs = TestBed.inject(AdminListPreferences);
          prefs.write('one', 'mail-suppressions', standardListProfile(25), 50);
          prefs.write('two', 'mail-suppressions', standardListProfile(25), 100);
          prefs.write('one', 'mail-outbox', standardListProfile(25), 100);
          write = jest.spyOn(prefs, 'write');
          read = jest.spyOn(api, 'suppressions').mockReturnValue(request);
        },
        url,
      );
      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith({ page, size });
      expect(write).not.toHaveBeenCalled();
      expect(router.url).toContain('other=kept');
      expect(router.url).toContain('#blocked');
      expect(navigate).toHaveBeenCalledTimes(replacements);
      if (replacements)
        expect(navigate).toHaveBeenCalledWith(
          [],
          expect.objectContaining({ replaceUrl: true, preserveFragment: true }),
        );
      expect(footer(fixture).state()).toBe('loading');
    },
  );

  it('persists only deliberate valid sizes per account/list and resets page atomically', async () => {
    const { fixture, router } = await render(
      true,
      () => undefined,
      '/?page=2&size=25&other=kept#blocked',
    );
    const prefs = TestBed.inject(AdminListPreferences);
    const write = jest.spyOn(prefs, 'write');
    footer(fixture).paginationChange.emit({ page: 1, size: 999 });
    expect(write).not.toHaveBeenCalled();
    footer(fixture).paginationChange.emit({ page: 1, size: 50 });
    await settle(fixture);
    expect(router.url).toBe('/?page=1&size=50&other=kept#blocked');
    expect(write).toHaveBeenCalledWith('one', 'mail-suppressions', expect.any(Object), 50);
    expect(prefs.read('two', 'mail-suppressions', standardListProfile(25))).toBeUndefined();
    expect(prefs.read('one', 'mail-outbox', standardListProfile(25))).toBeUndefined();
    account.set({ id: 'two' });
    await router.navigateByUrl('/');
    await settle(fixture);
    expect(footer(fixture).size()).toBe(25);
  });

  it('uses the default and still navigates when preference storage is unavailable', async () => {
    const { fixture, router } = await render(
      true,
      () => {
        const storage = TestBed.inject(DOCUMENT).defaultView?.localStorage;
        if (!storage) throw new Error('Missing test storage');
        jest.spyOn(Object.getPrototypeOf(storage) as Storage, 'getItem').mockImplementation(() => {
          throw new Error('blocked');
        });
        jest.spyOn(Object.getPrototypeOf(storage) as Storage, 'setItem').mockImplementation(() => {
          throw new Error('blocked');
        });
      },
      '/',
    );
    expect(footer(fixture).size()).toBe(25);
    footer(fixture).paginationChange.emit({ page: 1, size: 20 });
    await settle(fixture);
    expect(router.url).toContain('size=20');
  });

  it.each([0, 20])(
    'reloads after lifting a singleton last page and replaces it once, remaining total %s',
    async total => {
      let calls: jest.SpyInstance | undefined;
      const { fixture, root, router, navigate } = await render(
        true,
        api => {
          const items = Array.from({ length: total + 1 }, (_, index) => ({
            id: String(index).padStart(3, '0'),
            address: `blocked-${index}@example.invalid`,
            reason: 'hard_bounce',
            statusCode: '5.1.1',
            createdAt: '2031-03-04T10:00:00Z',
          }));
          Reflect.set(api, 'items', items);
          calls = jest.spyOn(api, 'suppressions');
        },
        `/?page=${total ? 2 : 1}&size=20#blocked`,
      );
      root.querySelector<HTMLButtonElement>('bx-table button')?.click();
      await settle(fixture);
      root
        .querySelector<HTMLButtonElement>('dialog footer bx-button[data-variant=primary] button')
        ?.click();
      await settle(fixture);
      await settle(fixture);
      expect(router.url).toBe('/?page=1&size=20#blocked');
      expect(navigate).toHaveBeenCalledTimes(total ? 1 : 0);
      expect(calls).toHaveBeenCalledTimes(total ? 3 : 2);
      expect(footer(fixture).total()).toBe(total);
      expect(root.textContent).toContain('Newsletter sending is held');
      expect(root.textContent).not.toContain('blocked-0@example.invalid');
      const table = fixture.debugElement.query(By.directive(Table));
      expect(table ? (table.componentInstance as Table).rows().length : 0).toBe(total);
    },
  );

  it('keeps controls for loading/error/zero/one page, drops stale answers, retains hold and gates writes', async () => {
    const pending = [new Subject<MailSuppressionList>(), new Subject<MailSuppressionList>()];
    const { fixture, root, router, navigate } = await render(
      true,
      api => {
        jest
          .spyOn(api, 'suppressions')
          .mockReturnValueOnce(
            of({ items: [], total: 0, page: 1, pages: 0, size: 25, newsletterHeld: true }),
          )
          .mockReturnValueOnce(pending[0] ?? new Subject())
          .mockReturnValueOnce(pending[1] ?? new Subject());
      },
      '/?page=1&size=25',
      false,
    );
    expect(footer(fixture).total()).toBe(0);
    expect(root.querySelector('bx-pagination .range')?.textContent).toContain('0');
    expect(root.querySelector('bx-pagination nav')).toBeNull();
    expect(root.textContent).not.toContain('Resume newsletter');
    expect(root.querySelector('bx-table button')).toBeNull();
    await router.navigateByUrl('/?page=2&size=25');
    await settle(fixture);
    expect(root.querySelector('bx-pagination select')?.hasAttribute('disabled')).toBe(true);
    expect(root.querySelector('bx-pagination .range')).toBeNull();
    await router.navigateByUrl('/?page=3&size=25');
    await settle(fixture);
    pending[0]?.next({ items: [], total: 0, page: 2, pages: 0, size: 25, newsletterHeld: false });
    pending[1]?.error(new Error('unavailable'));
    await settle(fixture);
    expect(footer(fixture).state()).toBe('error');
    expect(root.querySelector('bx-pagination .range')).toBeNull();
    expect(root.textContent).toContain('Newsletter sending is held');
    expect(navigate).not.toHaveBeenCalled();
    expect(router.url).toContain('page=3');
  });
});

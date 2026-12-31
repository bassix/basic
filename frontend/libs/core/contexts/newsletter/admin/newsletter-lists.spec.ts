import { DOCUMENT } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ApiError, type ApiMutationOptions } from '@basic/api';
import { ToastService } from '@basic/components';
import { AdminSession, adminAuthInterceptor } from '@basic/contexts/accounts/admin/auth';
import { HttpNewsletterListsApi, NewsletterListsApi } from '@basic/contexts/newsletter/api';
import { FakeNewsletterListsApi } from '@basic/contexts/newsletter/api/fake';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { firstValueFrom, of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../testing/dialog';
import { find, frame, settleAlerts, tabTo } from '../../../testing/dom';

import { AdminNewsletterLists, criteriaOf, LIST_KEY, listProblemOf } from './newsletter-lists';

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  await frame();
  await settleAlerts(fixture);
}

describe('list helpers', () => {
  it('names a refused change by the rule of the problem', () => {
    expect([
      listProblemOf(new ApiError(409, { code: 'in_use' })),
      listProblemOf(new ApiError(409, { code: 'name_conflict' })),
      listProblemOf(new ApiError(422)),
      listProblemOf(new ApiError(500)),
    ]).toEqual(['inUse', 'taken', 'invalid', 'failed']);
  });

  it('accepts only keys the server accepts and sends only the filled criteria', () => {
    expect(
      ['news', 'a-1', 'News', '-x', 'a b', 'x'.repeat(41)].map(key => LIST_KEY.test(key)),
    ).toEqual([true, true, false, false, false, false]);
    expect(
      criteriaOf({
        list: '',
        locale: 'de',
        source: ' ',
        from: '2026-01-01',
        to: '',
      }),
    ).toEqual({
      locale: 'de',
      from: '2026-01-01',
    });
  });
});

describe('AdminNewsletterLists', () => {
  const account = signal<{ id: string } | null>({ id: 'A' });
  const storage = (): Storage => {
    const store = TestBed.inject(DOCUMENT).defaultView?.localStorage;
    if (!store) throw new Error('Missing test storage');
    return store;
  };
  beforeAll(polyfillDialog);
  beforeEach(() => {
    account.set({ id: 'A' });
    document.defaultView?.localStorage.clear();
  });
  afterEach(() => document.body.replaceChildren());
  async function render(
    permissions: readonly string[],
    configure?: (api: FakeNewsletterListsApi) => void,
    http = false,
  ) {
    const api = new FakeNewsletterListsApi();
    const writable = signal(permissions.includes('newsletter.subscribers.write'));
    const generation = signal(0);
    configure?.(api);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([adminAuthInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        provideTransloco({
          config: {
            availableLangs: [...SUPPORTED_LOCALES],
            defaultLang: 'en',
            reRenderOnLangChange: true,
          },
          loader: AdminTranslationLoader,
        }),
        http
          ? { provide: NewsletterListsApi, useClass: HttpNewsletterListsApi }
          : { provide: NewsletterListsApi, useValue: api },
        {
          provide: AdminSession,
          useValue: {
            me: account,
            generation,
            clear: jest.fn(() => account.set(null)),
            can: (a: string) =>
              a === 'newsletter.subscribers.write' ? writable() : permissions.includes(a),
          },
        },
      ],
    });
    await TestBed.inject(AdminLanguage).choose('en');
    const fixture = TestBed.createComponent(AdminNewsletterLists);
    document.body.append(fixture.nativeElement as HTMLElement);
    if (http) {
      fixture.detectChanges();
      TestBed.inject(HttpTestingController)
        .expectOne('/api/admin/newsletter/lists')
        .flush(await firstValueFrom(api.overview()));
    }
    await settle(fixture);
    return {
      api,
      fixture,
      el: fixture.nativeElement as HTMLElement,
      writable,
      generation,
    };
  }

  const press = async (fixture: ComponentFixture<unknown>, el: HTMLElement, label: string) => {
    const button = [...el.querySelectorAll('bx-button')].find(b => b.textContent?.trim() === label);
    if (!button) throw new Error(`no button "${label}"`);
    const trigger = find<HTMLButtonElement>(button, 'button');
    trigger.focus();
    trigger.click();
    await settle(fixture);
  };

  it.each(['lists', 'segments'] as const)(
    'keeps the partial %s result visible through the real HTTP interceptor and stops after a 403',
    async section => {
      const { api, fixture, el } = await render(['newsletter.subscribers.write'], undefined, true);
      fixture.componentRef.setInput('section', section);
      await settle(fixture);
      const backend = TestBed.inject(HttpTestingController);
      const navigate = jest.spyOn(TestBed.inject(Router), 'navigate');
      const clear = jest.spyOn(TestBed.inject(AdminSession), 'clear');
      const overview = await firstValueFrom(api.overview());
      const ids = overview[section].slice(0, 3).map(row => row.id);
      const client = TestBed.inject(NewsletterListsApi);
      const method = section === 'lists' ? 'deleteList' : 'deleteSegment';
      const original = client[method].bind(client);
      const secondRequest = new Promise<void>(resolve => {
        jest
          .spyOn(client, method)
          .mockImplementation((id: string, options?: ApiMutationOptions) => {
            const response = original(id, options);
            if (id === ids[1]) resolve();
            return response;
          });
      });
      for (const box of [
        ...el.querySelectorAll<HTMLInputElement>('tbody input[type=checkbox]'),
      ].slice(0, 3)) {
        box.click();
        await settle(fixture);
      }
      await press(
        fixture,
        find<HTMLElement>(el, 'bx-list-toolbar .bulk'),
        section === 'lists' ? 'Delete list' : 'Delete segment',
      );
      const component = fixture.componentInstance as unknown as {
        deleteSelected(): Promise<void>;
      };
      const remove = jest.spyOn(component, 'deleteSelected');
      find<HTMLButtonElement>(el, 'dialog[open] footer bx-button:last-child button').click();
      backend.expectOne('/api/admin/newsletter/' + section + '/' + ids[0]).flush(null);
      await secondRequest;
      backend
        .expectOne('/api/admin/newsletter/' + section + '/' + ids[1])
        .flush(null, { status: 403, statusText: 'Forbidden' });
      const completion = remove.mock.results[0];
      if (completion?.type !== 'return') throw new Error('Bulk deletion did not start');
      await completion.value;
      await settle(fixture);
      expect(navigate).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      expect(el.querySelector('bx-list-report')?.textContent).toContain(
        '1 permanently deleted, 2 skipped.',
      );
      expect(el.querySelector('bx-list-report')?.textContent).toContain('Missing permission.');
      expect(el.querySelector('bx-list-report')?.textContent).toContain('Not attempted.');
      expect(document.activeElement).toBe(el.querySelector('bx-list-report .details button'));
      backend.verify();
    },
  );

  it.each(['lists', 'segments'] as const)(
    'can select %s row 501 alone and reports an oversized page selection',
    async section => {
      // Render only the selection controls; the 501-row boundary belongs to the feature adapter.
      TestBed.overrideComponent(AdminNewsletterLists, {
        set: {
          template: `
          <bx-checkbox (checkedChange)="selectRows(['row-500'])">Last row</bx-checkbox>
          <bx-checkbox (checkedChange)="selectRows(everyRow)">Select page</bx-checkbox>
          <span class="selected-count">{{ selection.selectedIds().length }}</span>
        `,
        },
      });
      const { fixture, el } = await render(['newsletter.subscribers.write'], api => {
        const rows = Array.from({ length: 501 }, (_, index) => ({
          id: 'row-' + index,
          key: 'row-' + index,
          names: { en: 'Row ' + index },
          public: false,
          members: 0,
          confirmed: 0,
          name: 'Row ' + index,
          criteria: {},
        }));
        jest.spyOn(api, 'overview').mockReturnValue(of({ lists: rows, segments: rows }));
      });
      fixture.componentRef.setInput('section', section);
      Object.assign(fixture.componentInstance, {
        everyRow: Array.from({ length: 501 }, (_, index) => 'row-' + index),
      });
      await settle(fixture);
      find<HTMLInputElement>(el, 'bx-checkbox:first-child input').click();
      await settle(fixture);
      const component = fixture.componentInstance as unknown as {
        selection: { selectedIds: () => readonly string[] };
        selectionStatus: () => string | undefined;
      };
      expect(component.selection.selectedIds()).toEqual(['row-500']);
      expect(component.selectionStatus()).toBeUndefined();
      find<HTMLInputElement>(el, 'bx-checkbox:nth-child(2) input').click();
      await settle(fixture);
      expect(component.selection.selectedIds()).toEqual(
        Array.from({ length: 500 }, (_, index) => 'row-' + index),
      );
      expect(el.querySelector('.selected-count')?.textContent).toBe('500');
      // The toolbar shows it in place of "500 selected", for as long as it is true.
      expect(component.selectionStatus()).toBe('500 selected. Select up to 500 items per action.');
      find<HTMLInputElement>(el, 'bx-checkbox:first-child input').click();
      await settle(fixture);
      expect(component.selectionStatus()).toBeUndefined();
    },
  );

  it.each(['lists', 'segments'] as const)(
    'deletes only a non-adjacent selected pair of %s after one confirmation and handles mixed failures',
    async section => {
      const { api, fixture, el } = await render(['newsletter.subscribers.write']);
      fixture.componentRef.setInput('section', section);
      await settle(fixture);
      const remove = jest.spyOn(api, section === 'lists' ? 'deleteList' : 'deleteSegment');
      const rows = [...el.querySelectorAll<HTMLInputElement>('tbody input[type=checkbox]')];
      rows[1]?.click();
      await settle(fixture);
      rows[3]?.click();
      await settle(fixture);
      expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain(
        '2 selected',
      );
      const button = find<HTMLButtonElement>(el, 'bx-list-toolbar .action button');
      button.click();
      await settle(fixture);
      expect(el.querySelectorAll('dialog[open]')).toHaveLength(1);
      expect(el.querySelector('dialog[open] h2')?.textContent).toContain('2 selected');
      expect(button.closest('bx-button')?.getAttribute('data-variant')).toBe('danger');
      const warning = el.querySelector('dialog[open]')?.textContent;
      expect(warning).toContain('This cannot be undone.');
      expect(warning).toContain(
        section === 'lists'
          ? 'The people stay subscribed.'
          : 'Campaigns that already use them keep their own copies.',
      );
      find<HTMLButtonElement>(el, 'dialog[open] footer bx-button:first-child button').click();
      await settle(fixture);
      expect(remove).not.toHaveBeenCalled();
      button.click();
      await settle(fixture);
      const pending = new Subject<void>();
      remove
        .mockReturnValueOnce(pending)
        .mockReturnValueOnce(throwError(() => new ApiError(409, { code: 'in_use' })));
      const confirm = find<HTMLButtonElement>(
        el,
        'dialog[open] footer bx-button:last-child button',
      );
      confirm.click();
      confirm.click();
      expect(remove).toHaveBeenCalledTimes(1);
      pending.next();
      pending.complete();
      await settle(fixture);
      expect(remove.mock.calls).toEqual(
        section === 'lists'
          ? [
              ['018f0000-0000-7000-8000-0000000000a2', { handleForbidden: true }],
              ['demo-list-0', { handleForbidden: true }],
            ]
          : [
              ['demo-segment-form', { handleForbidden: true }],
              ['demo-segment-long', { handleForbidden: true }],
            ],
      );
      expect(el.querySelector('bx-list-report')?.textContent).toContain(
        '1 permanently deleted, 1 skipped.',
      );
      expect(el.querySelector('bx-list-report')?.textContent).toContain(
        section === 'lists' ? 'Product updates' : 'French-speaking',
      );
      expect(el.querySelector('bx-list-report')?.textContent).toContain(
        'A draft, scheduled or running campaign still targets this list.',
      );
      expect(el.querySelector('bx-table input:checked')).toBeNull();
      expect(el.querySelector('dialog[open]')).toBeNull();
      expect(document.activeElement).toBe(el.querySelector('bx-list-report .details button'));
    },
  );
  it('selects the page and clears consent and IDs on a Lists-to-Segments transition', async () => {
    const { fixture, el } = await render(['newsletter.subscribers.write']);
    find<HTMLInputElement>(el, 'input[data-select-all]').click();
    await settle(fixture);
    expect(find<HTMLInputElement>(el, 'thead input').checked).toBe(true);
    find<HTMLButtonElement>(el, 'bx-list-toolbar .action button').click();
    await settle(fixture);
    fixture.componentRef.setInput('section', 'segments');
    await settle(fixture);
    expect(el.querySelector('dialog[open]')).toBeNull();
    expect(el.querySelector('bx-list-toolbar .announcement')?.textContent).toContain('0 selected');
    expect(find<HTMLInputElement>(el, 'thead input').checked).toBe(false);
  });
  it('preserves a run across language and same-account updates', async () => {
    const { api, fixture, el } = await render(['newsletter.subscribers.write']);
    const pending = new Subject<void>();
    const remove = jest.spyOn(api, 'deleteList').mockReturnValueOnce(pending);
    const overview = jest.spyOn(api, 'overview');
    find<HTMLInputElement>(el, 'tbody input[type=checkbox]').click();
    await settle(fixture);
    find<HTMLButtonElement>(el, 'bx-list-toolbar .action button').click();
    await settle(fixture);
    find<HTMLButtonElement>(el, 'dialog[open] footer bx-button:last-child button').click();
    account.set({ id: 'A' });
    await TestBed.inject(AdminLanguage).choose('fr');
    await TestBed.inject(AdminLanguage).choose('en');
    await settle(fixture);
    expect(overview).not.toHaveBeenCalled();
    pending.next();
    pending.complete();
    await settle(fixture);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('1 permanently deleted.');
    expect(overview).toHaveBeenCalledTimes(1);
  });
  it('leaves a person who has gone on to another list alone when the selected ones have been deleted', async () => {
    const { api, fixture, el } = await render(['newsletter.subscribers.write']);
    const answer = new Subject<void>();
    const remove = jest.spyOn(api, 'deleteList').mockReturnValueOnce(answer);
    find<HTMLInputElement>(el, 'tbody input[type=checkbox]').click();
    await settle(fixture);
    find<HTMLButtonElement>(el, 'bx-list-toolbar .action button').click();
    await settle(fixture);
    find<HTMLButtonElement>(el, 'dialog[open] footer bx-button:last-child button').click();
    await settle(fixture);
    expect(remove).toHaveBeenCalledTimes(1);
    const next = find(el, 'tbody tr:last-child button');
    tabTo(next);
    answer.error(new ApiError(409, {}));
    await settle(fixture);
    expect(el.querySelector('bx-list-report')).not.toBeNull();
    expect(document.activeElement).toBe(next);
  });
  it.each(['account', 'permission', 'session', 'section'] as const)(
    'guards late deletions after %s changes',
    async change => {
      const { api, fixture, el, writable, generation } = await render([
        'newsletter.subscribers.write',
      ]);
      const pending = new Subject<void>();
      const remove = jest.spyOn(api, 'deleteList').mockReturnValue(pending);
      const rows = el.querySelectorAll<HTMLInputElement>('tbody input[type=checkbox]');
      rows[1]?.click();
      await settle(fixture);
      rows[3]?.click();
      await settle(fixture);
      find<HTMLButtonElement>(el, 'bx-list-toolbar .action button').click();
      await settle(fixture);
      find<HTMLButtonElement>(el, 'dialog[open] footer bx-button:last-child button').click();
      if (change === 'account') account.set({ id: 'B' });
      else if (change === 'permission') writable.set(false);
      else if (change === 'session') generation.update(value => value + 1);
      else fixture.componentRef.setInput('section', 'segments');
      await settle(fixture);
      pending.next();
      pending.complete();
      await settle(fixture);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(el.querySelector('dialog[open]')).toBeNull();
      if (change !== 'section') expect(el.querySelector('bx-list-report')).toBeNull();
    },
  );
  it('shows the lists with members and the reachable confirmed people, and no editing without the write action', async () => {
    const { el } = await render(['newsletter.subscribers.read']);
    expect(el.querySelector('tbody')?.textContent).toContain('News');
    expect(el.querySelector('tbody')?.textContent).toContain('12');
    expect(el.querySelector('tbody')?.textContent).toContain('9');
    expect(el.querySelector('bx-button.new-entry')).toBeNull();
    expect(el.querySelector('tbody bx-icon-button')).toBeNull();
    expect(el.querySelectorAll('tbody tr')).toHaveLength(8);
    expect(el.querySelector('tbody bx-badge')).toBeNull();
  });

  describe.each(['lists', 'segments'] as const)('%s pane composition', section => {
    it.each([true, false])(
      'keeps New above full-pane count/help with write permission=%s',
      async writable => {
        const { api, fixture, el } = await render([
          'newsletter.subscribers.read',
          ...(writable ? ['newsletter.subscribers.write'] : []),
        ]);
        const mutations = ['saveList', 'saveSegment', 'deleteList', 'deleteSegment'] as const;
        const spies = mutations.map(method => jest.spyOn(api, method));
        fixture.componentRef.setInput('section', section);
        await settle(fixture);
        const header = find<HTMLElement>(el, 'bx-action-bar.stacked');
        const filters = find<HTMLElement>(header, '.filters');
        const action = el.querySelector('bx-button.new-entry');
        const summary = find<HTMLElement>(header, '.summary');
        const line = find<HTMLElement>(summary, '[bar-summary].list-summary');
        const count = find<HTMLElement>(summary, 'p');
        const countText = count.textContent;
        const hint = find<HTMLElement>(summary, 'bx-admin-hint.compact');
        const toggle = find<HTMLButtonElement>(hint, 'button.toggle');
        const panel = find<HTMLElement>(hint, '[role="note"]');
        const table = find<HTMLElement>(el, 'bx-table');
        const expectStructure = (): void => {
          const toolbar = find<HTMLElement>(el, 'bx-list-toolbar');
          expect(el.firstElementChild).toBe(writable ? action : toolbar);
          if (writable) expect(action?.nextElementSibling).toBe(toolbar);
          expect(find(toolbar, '.tools').firstElementChild).toBe(header);
          expect(filters.childElementCount).toBe(0);
          expect(header.firstElementChild).toBe(filters);
          expect(header.lastElementChild).toBe(summary);
          expect(header.querySelector('.status bx-admin-hint')).toBeNull();
          expect([...summary.children]).toEqual([line]);
          expect([...line.children]).toEqual([count, hint]);
          expect([...hint.children]).toEqual([toggle, panel]);
          const rows = find(el, 'bx-list-rows');
          expect(toolbar.nextElementSibling).toBe(rows);
          expect(rows.firstElementChild).toBe(table);
          expect(count.textContent).toBe(countText);
        };
        if (writable) {
          expect(action?.textContent?.trim()).toBe(
            section === 'lists' ? 'New list' : 'New segment',
          );
        } else expect(action).toBeNull();
        expectStructure();
        expect(countText?.trim()).toBe(section === 'lists' ? 'Lists: 8' : 'Segments: 4');
        expect(count.getAttribute('aria-live')).toBe('polite');
        expect(toggle.getAttribute('aria-controls')).toBe(panel.id);
        expect(toggle.getAttribute('aria-label')).toBe(`About ${section}`);
        expect(toggle.querySelector('bx-icon svg')).not.toBeNull();
        expect(toggle.querySelector('span')).toBeNull();
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(panel.hidden).toBe(true);
        toggle.click();
        await settle(fixture);
        expectStructure();
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        expect(panel.hidden).toBe(false);
        expect(storage().getItem('bx_admin_hints:A')).toBe(
          JSON.stringify([`newsletter.${section}`]),
        );
        expect(panel.textContent).toContain(section === 'lists' ? 'topic' : 'saved filter');
        await press(fixture, hint, 'Hide hint');
        expectStructure();
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(panel.hidden).toBe(true);
        expect(document.activeElement).toBe(toggle);
        expect(storage().getItem('bx_admin_hints:A')).toBe('[]');
        if (!writable) {
          expect(el.querySelector('bx-dialog')).toBeNull();
          expect(el.querySelector('tbody bx-icon-button')).toBeNull();
          for (const spy of spies) expect(spy).not.toHaveBeenCalled();
        }
      },
    );
  });

  it.each(['lists', 'segments'] as const)(
    'restores %s help independently across recreation and account switches',
    async section => {
      let { fixture, el } = await render(['newsletter.subscribers.read']);
      const other = section === 'lists' ? 'segments' : 'lists';
      const show = async (value: 'lists' | 'segments'): Promise<void> => {
        fixture.componentRef.setInput('section', value);
        await settle(fixture);
      };
      const expanded = (): string | null => find(el, '.toggle').getAttribute('aria-expanded');
      await show(section);
      find<HTMLButtonElement>(el, '.toggle').click();
      await settle(fixture);
      expect(expanded()).toBe('true');
      await show(other);
      expect(expanded()).toBe('false');
      fixture.destroy();
      TestBed.resetTestingModule();
      ({ fixture, el } = await render(['newsletter.subscribers.read']));
      await show(section);
      expect(expanded()).toBe('true');
      expect(find<HTMLElement>(el, '[role="note"]').hidden).toBe(false);
      account.set({ id: 'B' });
      await settle(fixture);
      expect(expanded()).toBe('false');
      await show(other);
      find<HTMLButtonElement>(el, '.toggle').click();
      await settle(fixture);
      expect(expanded()).toBe('true');
      account.set({ id: 'A' });
      await settle(fixture);
      expect(expanded()).toBe('false');
      await show(section);
      expect(expanded()).toBe('true');
      await press(fixture, el, 'Hide hint');
      expect(document.activeElement).toBe(find(el, '.toggle'));
      fixture.destroy();
      TestBed.resetTestingModule();
      ({ fixture, el } = await render(['newsletter.subscribers.read']));
      await show(section);
      expect(expanded()).toBe('false');
      expect(find<HTMLElement>(el, '[role="note"]').hidden).toBe(true);
      expect(storage().getItem('bx_admin_hints:A')).toBe('[]');
      expect(storage().getItem('bx_admin_hints:B')).toBe(JSON.stringify([`newsletter.${other}`]));
    },
  );

  it('creates a list with its names and a segment with only the filled criteria', async () => {
    const { api, fixture, el } = await render([
      'newsletter.subscribers.read',
      'newsletter.subscribers.write',
    ]);
    const saveList = jest.spyOn(api, 'saveList');
    const saveSegment = jest.spyOn(api, 'saveSegment');
    await press(fixture, el, 'New list');
    expect(find<HTMLDialogElement>(el, 'dialog').open).toBe(true);
    await press(fixture, el, 'Save list');
    expect(el.querySelector('bx-form-field .error')?.textContent).toContain('not valid');
    expect(saveList).not.toHaveBeenCalled();
    const key = find<HTMLInputElement>(el, '#list-form input[name="key"]');
    key.value = 'Tips';
    key.dispatchEvent(new Event('input'));
    const german = find<HTMLInputElement>(el, '#list-form input[name="de"]');
    german.value = 'Tipps';
    german.dispatchEvent(new Event('input'));
    await settle(fixture);
    await press(fixture, el, 'Save list');
    expect(saveList).toHaveBeenCalledWith(null, {
      key: 'tips',
      names: { de: 'Tipps' },
      public: false,
    });
    expect(el.textContent).toContain('tips');
    expect(find<HTMLDialogElement>(el, 'dialog').open).toBe(false);
    expect(document.activeElement?.textContent).toContain('New list');
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe('List saved.');

    fixture.componentRef.setInput('section', 'segments');
    await settle(fixture);
    await press(fixture, el, 'New segment');
    const name = find<HTMLInputElement>(el, '#segment-form input[name="name"]');
    name.value = 'Germans';
    name.dispatchEvent(new Event('input'));
    const [, locale] = el.querySelectorAll<HTMLSelectElement>('#segment-form select');
    if (!locale) throw new Error('no language select');
    locale.value = 'de';
    locale.dispatchEvent(new Event('change'));
    await settle(fixture);
    const dialog = find(el, 'bx-dialog');
    const save = [...dialog.querySelectorAll('bx-button')].find(
      b => b.textContent?.trim() === 'Save segment',
    );
    find<HTMLButtonElement>(save as HTMLElement, 'button').click();
    await settle(fixture);
    expect(saveSegment).toHaveBeenCalledWith(null, {
      name: 'Germans',
      criteria: { locale: 'de' },
    });
    expect(el.querySelector('tbody')?.textContent).toContain('Language: Deutsch');
    find<HTMLButtonElement>(el, 'tbody button[aria-label="Delete segment Germans"]').click();
    await settle(fixture);
    expect(el.querySelector('bx-dialog h2')?.textContent).toContain(
      'Delete the segment "Germans"?',
    );
  });

  it('uses tertiary row actions for lists and segments and gives segment filters flexible width', async () => {
    const { fixture, el } = await render(['newsletter.subscribers.write']);
    for (const section of ['lists', 'segments']) {
      fixture.componentRef.setInput('section', section);
      await settle(fixture);
      const actions = el.querySelectorAll('tbody tr:first-child bx-icon-button bx-button');
      expect(actions).toHaveLength(2);
      expect([...actions].map(button => button.getAttribute('data-variant'))).toEqual([
        'tertiary',
        'tertiary',
      ]);
      if (section === 'segments') {
        expect(el.querySelector('thead th[data-wide]')?.textContent).toContain('Filter');
      }
      find<HTMLButtonElement>(el, 'tbody tr:first-child button[aria-label^="Delete"]').click();
      await settle(fixture);
      expect(
        el.querySelector('dialog footer bx-button[data-variant="danger"]')?.textContent,
      ).toContain(section === 'lists' ? 'Delete list' : 'Delete segment');
      await press(fixture, el, 'Cancel');
    }
  });

  it('blocks invalid typed dates, including reversed ranges, and saves localized dates as ISO criteria', async () => {
    const { api, fixture, el } = await render(['newsletter.subscribers.write']);
    const save = jest.spyOn(api, 'saveSegment');
    fixture.componentRef.setInput('section', 'segments');
    await settle(fixture);
    await press(fixture, el, 'New segment');
    const name = find<HTMLInputElement>(el, '#segment-form input[name="name"]');
    name.value = 'November';
    name.dispatchEvent(new Event('input'));
    const from = find<HTMLInputElement>(el, 'bx-date-field input');
    const to = find<HTMLInputElement>(
      el,
      '#segment-form bx-form-field:last-child bx-date-field input',
    );
    const submit = find<HTMLButtonElement>(el, 'dialog footer bx-button:last-child button');
    const type = async (field: HTMLInputElement, value: string) => {
      field.value = value;
      field.dispatchEvent(new Event('input'));
      await settle(fixture);
    };
    await type(from, '10/11/2026');
    await type(to, '20/11/2026');
    expect(submit.disabled).toBe(false);
    for (const [field, invalid, valid] of [
      [from, '21/11/2026', '10/11/2026'],
      [to, '09/11/2026', '20/11/2026'],
      [from, '31/02/2026', '10/11/2026'],
    ] as const) {
      await type(field, invalid);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(submit.disabled).toBe(true);
      find(el, '#segment-form').dispatchEvent(new Event('submit', { cancelable: true }));
      await settle(fixture);
      expect(save).not.toHaveBeenCalled();
      await type(field, valid);
      expect(submit.disabled).toBe(false);
    }
    await press(fixture, el, 'Save segment');
    expect(save).toHaveBeenCalledWith(null, {
      name: 'November',
      criteria: { from: '2026-11-10', to: '2026-11-20' },
    });
    expect(find<HTMLDialogElement>(el, 'dialog').open).toBe(false);
  });

  it('clears date errors on close and reopens new or existing segments with their own values', async () => {
    const { fixture, el } = await render(['newsletter.subscribers.write']);
    fixture.componentRef.setInput('section', 'segments');
    await settle(fixture);
    for (const existing of [false, true]) {
      await press(fixture, el, 'New segment');
      for (const date of el.querySelectorAll<HTMLInputElement>('bx-date-field input')) {
        date.value = '31/02/2026';
        date.dispatchEvent(new Event('input'));
        await settle(fixture);
        expect(date.getAttribute('aria-invalid')).toBe('true');
      }
      await settle(fixture);
      expect(
        find<HTMLButtonElement>(el, 'dialog footer bx-button:last-child button').disabled,
      ).toBe(true);
      await press(fixture, el, 'Cancel');
      if (existing) {
        find<HTMLButtonElement>(
          el,
          'tbody button[aria-label="Edit segment New sign-ups in November"]',
        ).click();
        await settle(fixture);
      } else await press(fixture, el, 'New segment');
      expect(
        [...el.querySelectorAll<HTMLInputElement>('bx-date-field input')].map(date => date.value),
      ).toEqual(existing ? ['01/11/2026', '30/11/2026'] : ['', '']);
      expect(el.querySelector('bx-date-field .error')).toBeNull();
      expect(
        find<HTMLButtonElement>(el, 'dialog footer bx-button:last-child button').disabled,
      ).toBe(false);
      await press(fixture, el, 'Cancel');
    }
  });

  it('says only that the name of a segment is missing after a limited save', async () => {
    const { api, fixture, el } = await render(['newsletter.subscribers.write']);
    const save = jest
      .spyOn(api, 'saveSegment')
      .mockReturnValue(throwError(() => new ApiError(429, { retryAfter: 125 })));
    fixture.componentRef.setInput('section', 'segments');
    await settle(fixture);
    find<HTMLButtonElement>(
      el,
      'tbody button[aria-label="Edit segment New sign-ups in November"]',
    ).click();
    await settle(fixture);
    await press(fixture, el, 'Save segment');
    expect(el.querySelector('dialog[open] bx-rate-limit-notice')).not.toBeNull();
    const name = find<HTMLInputElement>(el, '#segment-form input[name="name"]');
    name.value = '';
    name.dispatchEvent(new Event('input'));
    await settle(fixture);
    find(el, '#segment-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(fixture);
    expect(save).toHaveBeenCalledTimes(1);
    expect(el.querySelector('dialog[open] bx-rate-limit-notice')).toBeNull();
    expect(name.getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps server date violations in the corresponding form-field error slot', async () => {
    const { api, fixture, el } = await render(['newsletter.subscribers.write']);
    jest.spyOn(api, 'saveSegment').mockReturnValue(
      throwError(
        () =>
          new ApiError(422, {
            violations: [{ field: 'criteria.to', code: 'invalid' }],
          }),
      ),
    );
    fixture.componentRef.setInput('section', 'segments');
    await settle(fixture);
    find<HTMLButtonElement>(
      el,
      'tbody button[aria-label="Edit segment New sign-ups in November"]',
    ).click();
    await settle(fixture);
    await press(fixture, el, 'Save segment');
    const to = find<HTMLInputElement>(
      el,
      '#segment-form bx-form-field:last-child bx-date-field input',
    );
    expect(to.getAttribute('aria-invalid')).toBe('true');
    expect(to.closest('bx-form-field')?.querySelector('.error')?.textContent).toContain(
      'not valid',
    );
    expect(find<HTMLDialogElement>(el, 'dialog').open).toBe(true);
  });

  it('shows why a list could not be saved or deleted and keeps the dialog open', async () => {
    const { api, fixture, el } = await render([
      'newsletter.subscribers.read',
      'newsletter.subscribers.write',
    ]);
    jest.spyOn(api, 'deleteList').mockImplementation(() => {
      throw new ApiError(409, { code: 'in_use' });
    });
    find<HTMLButtonElement>(el, 'tbody button[aria-label="Delete list News"]').click();
    await settle(fixture);
    expect(el.querySelector('bx-dialog h2')?.textContent).toContain('Delete the list "News"?');
    expect(el.querySelector('bx-dialog')?.textContent).toContain('cannot be undone');
    const confirm = [...document.querySelectorAll('bx-dialog bx-button')].find(
      b => b.textContent?.trim() === 'Delete list',
    );
    find<HTMLButtonElement>(confirm as HTMLElement, 'button').click();
    await settle(fixture);
    expect(el.querySelector('bx-dialog bx-alert')?.textContent).toContain(
      'still targets this list',
    );
  });

  it('keeps names after a key conflict and puts the refusal on the key field', async () => {
    const { api, fixture, el } = await render(['newsletter.subscribers.write']);
    const save = jest.spyOn(api, 'saveList');
    await press(fixture, el, 'New list');
    for (const [name, value] of [
      ['key', 'news'],
      ['en', 'My new list'],
    ]) {
      const input = find<HTMLInputElement>(el, '#list-form input[name="' + name + '"]');
      input.value = value ?? '';
      input.dispatchEvent(new Event('input'));
    }
    await settle(fixture);
    await press(fixture, el, 'Save list');
    expect(save).toHaveBeenCalledTimes(1);
    expect(find<HTMLInputElement>(el, 'input[name="key"]').getAttribute('aria-invalid')).toBe(
      'true',
    );
    const key = find<HTMLInputElement>(el, 'input[name="key"]');
    const field = key.closest<HTMLElement>('bx-form-field');
    if (!field) throw new Error('Missing key field');
    const error = find<HTMLElement>(field, '.error');
    expect(error.textContent).toContain('already');
    expect(key.getAttribute('aria-describedby')?.split(' ')).toContain(error.id);
    expect(find<HTMLInputElement>(el, 'input[name="en"]').value).toBe('My new list');
    expect(find<HTMLDialogElement>(el, 'dialog').open).toBe(true);
  });

  it.each(['lists', 'segments'] as const)(
    'keeps the help through a failed and empty %s overview and names the number once it is known',
    async section => {
      const { api, fixture, el } = await render(['newsletter.subscribers.write'], api => {
        jest.spyOn(api, 'overview').mockReturnValue(throwError(() => new ApiError(500)));
      });
      fixture.componentRef.setInput('section', section);
      await settle(fixture);
      const count = section === 'lists' ? 'Lists: 0' : 'Segments: 0';
      expect(el.querySelector('bx-error-state')?.textContent).toContain('could not be loaded');
      expect(el.querySelector('bx-action-bar .list-summary > p')?.textContent?.trim()).toBe('');
      expect(el.querySelector('bx-action-bar .toggle')?.getAttribute('aria-label')).toBe(
        `About ${section}`,
      );
      jest.spyOn(api, 'overview').mockReturnValue(of({ lists: [], segments: [] }));
      await press(fixture, el, 'Try again');
      expect(el.querySelector('bx-empty-state')?.textContent).toContain(`No ${section} yet`);
      expect(el.querySelector('bx-button.new-entry')?.textContent).toContain(
        section === 'lists' ? 'New list' : 'New segment',
      );
      expect(el.querySelector('bx-action-bar .summary')?.textContent).toContain(count);
      expect(el.querySelector('bx-action-bar .toggle')).not.toBeNull();
    },
  );

  it('prefers the admin language, then the first available name', async () => {
    const { fixture, el } = await render([], api => {
      jest.spyOn(api, 'overview').mockReturnValue(
        of({
          lists: [
            {
              id: 'l',
              key: 'news',
              names: { pl: 'Pierwsza', en: 'English', de: 'Deutsch' },
              public: false,
              members: 2,
              confirmed: 1,
            },
          ],
          segments: [],
        }),
      );
    });
    await TestBed.inject(AdminLanguage).choose('de');
    await settle(fixture);
    expect(el.querySelector('tbody th')?.textContent).toContain('Deutsch');
    await TestBed.inject(AdminLanguage).choose('fr');
    await settle(fixture);
    expect(el.querySelector('tbody th')?.textContent).toContain('Pierwsza');
  });
});

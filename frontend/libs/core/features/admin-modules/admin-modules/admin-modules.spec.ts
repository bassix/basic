import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router, type Routes } from '@angular/router';
import { type AdminModule, ApiError, ModuleState, ModulesAdminApi } from '@basic/api';
import { FAKE_MODULES } from '@basic/api/fake';
import { ToastService } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { PROJECT_ADMIN_HOMES } from '@basic/features/admin-layout/admin-modules';
import { adminPage } from '@basic/features/admin-layout/admin-page';
import {
  type ProjectAdminModule,
  projectAdminHomes,
} from '@basic/features/admin-layout/project-modules';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { type Observable, of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../testing/dialog';
import { find, frame } from '../../../testing/dom';
import { settle } from '../../../testing/settle';

import { AdminModules } from './admin-modules';

const SERVICES = {
  name: 'Services',
  purpose: 'The services the agency runs.',
  facts: { website: 'Nothing.', admin: 'The page Services.', mail: 'No e-mails.', data: 'None.' },
};
const RECORDS = { ...SERVICES, name: 'Records' };
/** A second module of the build-out, already on. */
const WITH_RECORDS: readonly AdminModule[] = [
  ...FAKE_MODULES,
  {
    id: 'project_records',
    core: false,
    available: true,
    active: true,
    default: false,
    origin: 'project',
  },
];
const SERVICES_MODULE: ProjectAdminModule = {
  name: 'services',
  icon: 'view_list',
  pages: [
    {
      path: '',
      title: 'project.services.title',
      layout: 'workspace',
      permission: 'project.services.read',
      loadComponent: () => Promise.reject(new Error('not loaded')),
    },
  ],
};
const FRAME: Routes = [
  {
    path: 'customers/settings',
    data: adminPage({
      title: 'admin.moduleSettings.customers',
      layout: 'form',
      permission: 'settings.identity.read',
    }),
  },
  {
    path: 'statistics/settings',
    data: adminPage({
      title: 'admin.moduleSettings.statistics',
      layout: 'form',
      permission: 'settings.security.read',
    }),
  },
];
const switchedOn = FAKE_MODULES.map(module =>
  module.id === 'project_services' ? { ...module, active: true } : module,
);

describe('AdminModules', () => {
  beforeAll(polyfillDialog);

  async function render(
    options: {
      list?: () => Observable<readonly AdminModule[]>;
      switch?: () => Observable<readonly AdminModule[]>;
      permissions?: readonly string[];
      language?: 'en' | 'de';
    } = {},
  ) {
    const permissions = options.permissions ?? ['modules.write', 'project.services.read'];
    const api = {
      data: jest.fn((id: string) =>
        of({
          active: true,
          total: id === 'contact' ? 200 : 0,
          counts: { enquiries: 162, attachments: 38 },
        }),
      ),
      eraseData: jest.fn(() => of({ queued: true })),
      list: jest.fn(options.list ?? (() => of(FAKE_MODULES))),
      switch: jest.fn(options.switch ?? (() => of(switchedOn))),
    };
    const session = {
      generation: () => 1,
      can: (permission: string | undefined) =>
        permission === undefined || permissions.includes(permission),
      load: jest.fn(() => Promise.resolve(null)),
    };

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { parent: { routeConfig: { children: FRAME } } } },
        { provide: PROJECT_ADMIN_HOMES, useValue: projectAdminHomes([SERVICES_MODULE]) },
        { provide: ModulesAdminApi, useValue: api },
        { provide: AdminSession, useValue: session },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    await TestBed.inject(AdminLanguage).choose(options.language ?? 'en');
    TestBed.inject(TranslocoService).setTranslation(
      { project: { services: SERVICES, records: RECORDS } },
      'en',
      { merge: true },
    );
    const fixture: ComponentFixture<AdminModules> = TestBed.createComponent(AdminModules);

    const root = fixture.nativeElement as HTMLElement;
    // a notice fills its live region one frame after it is in the page
    const rendered = async (): Promise<void> => {
      await settle(fixture);
      await frame();
      fixture.detectChanges();
    };
    const texts = (selector: string, within: ParentNode = root): string[] =>
      [...within.querySelectorAll(selector)].map(node => node.textContent?.trim() ?? '');
    const press = async (label: string, scope: ParentNode = root): Promise<void> => {
      const button = [...scope.querySelectorAll('button')].find(
        item => item.textContent?.trim() === label,
      );

      const control = scope.querySelector<HTMLInputElement>('[role=switch]');
      if (control && ['Switch on', 'Switch off'].includes(label)) control.click();
      else button?.click();
      await rendered();
    };

    await rendered();

    return { fixture, root, api, session, texts, press, rendered };
  }

  it('shows every optional module with its state, and platform rows with a note for left-out modules', async () => {
    const { root, texts } = await render();

    expect(texts('.modules [role="heading"]')).toEqual([
      'Customers',
      'Contact',
      'Blog',
      'Newsletter',
      'Statistics',
      'Services',
      'Website',
      'Accounts',
      'Content',
      'Media',
    ]);
    expect(texts('.modules .state')).toEqual([
      'Off',
      'On',
      'On',
      'On',
      'On',
      'Off',
      'On',
      'On',
      'On',
      'On',
    ]);
    expect([...root.querySelectorAll('.project li')].map(item => item.id).at(-1)).toBe(
      'module-project_services',
    );
    expect(texts('.note')).toEqual([
      'Not included in this installation: Comments. Whoever maintains your website can change that.',
    ]);
    expect(root.textContent).not.toContain('project_services');
  });

  it('combines the state view with a case-insensitive name search and reveals a linked row outside it', async () => {
    const list = FAKE_MODULES.map(item =>
      item.id === 'comments' ? { ...item, available: true, requires: ['blog'] } : item,
    );
    const { root, rendered, texts } = await render({ list: () => of(list) });
    const tabs = root.querySelectorAll<HTMLButtonElement>('[role=tab]');
    expect([...tabs].map(tab => tab.getAttribute('aria-label'))).toEqual([
      'All 11',
      'On 8',
      'Off 3',
    ]);
    tabs[2]?.click();
    await rendered();
    expect(texts('.modules .state')).toEqual(['Off', 'Off', 'Off']);
    const input = root.querySelector<HTMLInputElement>('bx-search-field input');
    if (!input) throw new Error('Missing module search');
    input.value = '  COMM ';
    input.dispatchEvent(new Event('input'));
    await rendered();
    expect(texts('.modules [role=heading]')).toEqual(['Comments']);
    root.querySelector<HTMLAnchorElement>('#module-comments a[href="#m-blog"]')?.click();
    await rendered();
    expect(input.value).toBe('');
    expect(root.ownerDocument.activeElement?.id).toBe('m-blog');
  });

  it('requires Blog before Comments and offers a separate confirmation when Blog returns', async () => {
    const list = FAKE_MODULES.map(item =>
      item.id === 'comments'
        ? { ...item, available: true, requires: ['blog'] }
        : item.id === 'blog'
          ? { ...item, active: false }
          : item,
    );
    const { root, press, api } = await render({
      list: () => of(list),
      switch: () => of(list.map(item => (item.id === 'blog' ? { ...item, active: true } : item))),
    });
    expect(root.querySelector<HTMLInputElement>('#module-comments input')?.disabled).toBe(true);
    expect(find(root, '#module-comments a').textContent).toMatch(/Off\s*Blog/);
    const blog = find(root, '#module-blog');
    await press('Switch on', blog);
    expect(blog.querySelector<HTMLInputElement>('input')?.checked).toBe(false);
    await press('Switch on', find(root, 'bx-dialog'));
    expect(api.switch).toHaveBeenCalledWith('blog', true);
    await press('Switch on Comments too', blog);
    expect(find(root, 'dialog h2').textContent).toBe('Switch on Comments?');
    expect(api.switch).toHaveBeenCalledTimes(1);
  });

  it('offers the confirmed switch and three row facts for every available optional module', async () => {
    const { root, texts } = await render();
    const newsletter = find(root, '#module-newsletter');
    const services = find(root, '#module-project_services');

    expect(texts('.state', newsletter)).toEqual(['On']);
    expect(find(newsletter, '[role=switch]').getAttribute('aria-label')).toBe(
      'Switch off Newsletter',
    );
    expect(newsletter?.querySelectorAll('dt')).toHaveLength(3);
    for (const id of ['customers', 'contact', 'blog', 'statistics']) {
      const card = root.querySelector('#module-' + id);
      expect(card?.querySelector('[role=switch]')?.getAttribute('aria-label')).toMatch(
        /^Switch (on|off) /,
      );
      expect(card?.querySelectorAll('dt')).toHaveLength(3);
    }
    expect(texts('.about > p, dt', services)).toEqual([
      'The services the agency runs.',
      'Navigation:',
      'Website:',
      'Data:',
    ]);
    expect(texts('.state', services)).toEqual(['Off']);
    expect(services?.querySelector('[role=switch]')?.getAttribute('aria-label')).toBe(
      'Switch on Services',
    );
  });

  it.each([
    ['statistics', 'Cookie-free visit counts without identifying visitors.', 'security'],
    ['customers', 'Private customers, companies, contact details and addresses.', 'identity'],
  ])(
    'links %s to its settings only when the account may open them',
    async (id, description, area) => {
      const list = () =>
        of(FAKE_MODULES.map(item => (item.id === id ? { ...item, active: true } : item)));
      const allowed = await render({ list, permissions: [`settings.${area}.read`] });
      if (id === 'customers') {
        const modules = TestBed.inject(ModuleState);
        modules.adopt(['customers']);
        await allowed.rendered();
        expect(allowed.root.querySelector('#module-customers .settings-link')).toBeNull();
        modules.adopt(['customers', 'customer_account']);
        await allowed.rendered();
      }
      const link = allowed.root.querySelector(`#module-${id} .settings-link`);
      const label = 'Settings';

      expect(link?.textContent.trim()).toBe(label);
      expect(link?.getAttribute('href')).toBe(
        id === 'customers' ? '/customers/settings' : '/statistics/settings',
      );
      const purpose = allowed.texts(`#module-${id} .about p`);
      expect(purpose).toEqual([description]);

      TestBed.resetTestingModule();
      const other = await render({ list, permissions: [] });
      if (id === 'customers') {
        TestBed.inject(ModuleState).adopt(['customers', 'customer_account']);
        await other.rendered();
      }

      expect(other.texts(`#module-${id} .about p`)).toEqual(purpose);
      expect(other.root.querySelector(`#module-${id} a`)).toBeNull();
    },
  );

  it('uses the customer page term for addresses on the German module card', async () => {
    const { texts } = await render({
      language: 'de',
      list: () =>
        of(FAKE_MODULES.map(item => (item.id === 'customers' ? { ...item, active: true } : item))),
    });
    const addresses = TestBed.inject(TranslocoService).translate<string>(
      'account.area.nav.addresses',
    );
    expect(addresses).toBe('Adressen');
    expect(texts('#module-customers .about p')).toEqual([expect.stringContaining(addresses)]);
  });

  it('names an unavailable customer module without offering a settings link', async () => {
    const { root, texts } = await render({
      list: () =>
        of(
          FAKE_MODULES.map(module =>
            module.id === 'customers' ? { ...module, available: false } : module,
          ),
        ),
    });

    expect(root.querySelector('#module-customers')).toBeNull();
    expect(texts('.note').at(-1)).toBe(
      'Not included in this installation: Customers, Comments. Whoever maintains your website can change that.',
    );
  });

  it.each([
    { active: true, code: 'other', dependant: 'comments' },
    { active: true, code: 'module_active_dependants', dependant: 'blog' },
    { active: false, code: 'module_active_dependants', dependant: 'comments' },
  ])(
    'refuses a cascade for $code with $dependant (active=$active)',
    async ({ active, code, dependant }) => {
      const list = FAKE_MODULES.map(module =>
        module.id === 'blog'
          ? { ...module, active }
          : module.id === 'comments'
            ? { ...module, available: true, active: !active, requires: ['blog'] }
            : module,
      );
      const { root, press, texts } = await render({
        list: () => of(list),
        switch: () => throwError(() => new ApiError(409, { code, dependants: [dependant] })),
      });
      const action = active ? 'Switch off' : 'Switch on';
      await press(action, find(root, '#module-blog'));
      const dialog = find(root, 'bx-dialog');
      expect(texts('h2', dialog)).toEqual([action + ' Blog?']);
      await press(action, dialog);
      expect(dialog.querySelector('bx-alert')).not.toBeNull();
      expect(dialog.querySelector('strong[aria-live]')).toBeNull();
    },
  );

  it.each([true, false])(
    'names active dependants before cascade (known up front: %s)',
    async known => {
      const list = FAKE_MODULES.map(module =>
        module.id === 'comments'
          ? { ...module, available: true, active: known, requires: ['blog'] }
          : module,
      );
      const off = list.map(module =>
        module.id === 'blog' || module.id === 'comments' ? { ...module, active: false } : module,
      );
      let stale = !known;
      const { root, api, texts, press } = await render({
        list: () => of(list),
        switch: () => {
          if (!stale) return of(off);
          stale = false;
          return throwError(
            () => new ApiError(409, { code: 'module_active_dependants', dependants: ['comments'] }),
          );
        },
      });
      const toast = jest.spyOn(TestBed.inject(ToastService), 'show');
      await press('Switch off', find(root, '#module-blog'));
      const dialog = find(root, 'bx-dialog');
      expect(api.switch).not.toHaveBeenCalled();
      if (!known) {
        await press('Switch off', dialog);
        expect(api.switch).toHaveBeenCalledWith('blog', false);
        expect(toast).not.toHaveBeenCalled();
      }
      expect(dialog.textContent).toContain(
        'Comments needs Blog, so both are switched off together. Nothing is deleted.',
      );
      expect(texts('h2', dialog)).toEqual(['Switch off Blog and Comments?']);
      await press('Switch off 2 modules', dialog);
      expect(api.switch).toHaveBeenLastCalledWith('blog', false, true);
      expect(texts('#module-blog .state, #module-comments .state')).toEqual(['Off', 'Off']);
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast).toHaveBeenCalledWith('Blog and Comments are off. Nothing was deleted.', {
        kind: 'success',
        snackbar: true,
      });
    },
  );

  it('reloads a conflicting preview and allows a retry with the updated counts', async () => {
    const { api, root, press, rendered } = await render();
    const row = find(root, '#module-contact');
    expect(find(row, 'bx-menu-button .label').textContent).toBe('More actions for Contact');
    await press('Delete data…', row);
    const dialog = find(row, 'bx-dialog');
    expect(dialog.textContent).toContain('Your password');
    const enter = async (selector: string, value: string): Promise<void> => {
      const field = find<HTMLInputElement>(dialog, selector);
      field.value = value;
      field.dispatchEvent(new Event('input'));
      await rendered();
    };
    await enter('input', 'Contact');
    await enter('input[type=password]', 'first');
    api.eraseData.mockReturnValueOnce(
      throwError(() => new ApiError(409, { code: 'state_conflict' })),
    );
    api.data.mockReturnValueOnce(
      of({ active: false, total: 2, counts: { enquiries: 1, attachments: 1 } }),
    );
    const danger = find<HTMLButtonElement>(dialog, 'bx-button[variant=danger] button');
    danger.click();
    await rendered();
    expect(dialog.textContent).toContain('Review the updated count');
    expect(dialog.textContent).toContain('1 attachment');
    expect(dialog.textContent).not.toContain('form stays online');
    expect(danger.textContent?.trim()).toBe('Delete 1 contact request');
    expect(danger.disabled).toBe(false);
    expect(find<HTMLInputElement>(dialog, 'input[type=password]').value).toBe('');
    await enter('input[type=password]', 'second');
    danger.click();
    await rendered();
    expect(api.eraseData).toHaveBeenLastCalledWith('contact', {
      name: 'Contact',
      total: 2,
      active: false,
      password: 'second',
    });
  });

  it('requires the exact name and sends the current password without switching Contact off', async () => {
    const { api, root, press, rendered } = await render();
    const row = find(root, '#module-contact');
    await press('Delete data…', row);
    const dialog = find(row, 'bx-dialog');
    expect(dialog.textContent).toContain('38 attachments');
    expect(dialog.textContent).toContain('form stays online');
    const danger = find<HTMLButtonElement>(dialog, 'bx-button[variant=danger] button');
    const enter = async (selector: string, value: string): Promise<void> => {
      const field = find<HTMLInputElement>(dialog, selector);
      field.value = value;
      field.dispatchEvent(new Event('input'));
      await rendered();
    };
    await enter('input', 'contact');
    expect(danger.disabled).toBe(true);
    await enter('input', 'Contact');
    expect(danger.disabled).toBe(false);
    await enter('input[type=password]', 'current');
    danger.click();
    await rendered();
    expect(api.eraseData).toHaveBeenCalledWith('contact', {
      name: 'Contact',
      total: 200,
      active: true,
      password: 'current',
    });
    expect(api.switch).not.toHaveBeenCalled();
    expect(row.querySelector('input[type=password]')).toBeNull();
  });

  it('switches after the confirmation: the card, a toast, and the session is read again for menu and permissions', async () => {
    const { root, api, session, texts, press } = await render();
    const toast = jest.spyOn(TestBed.inject(ToastService), 'show');
    const visit = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);

    await press('Switch on', root.querySelector('#module-project_services') ?? root);
    const dialog = root.querySelector('bx-dialog') ?? root;

    expect(dialog.querySelector('h2')?.textContent).toBe('Switch on Services?');
    expect(api.switch).not.toHaveBeenCalled();

    await press('Switch on', dialog);

    expect(api.switch).toHaveBeenCalledWith('project_services', true);
    expect(texts('.project .state').at(-1)).toBe('On');
    expect(toast).toHaveBeenCalledWith('Services is on.', { kind: 'success', snackbar: true });
    expect(session.load).toHaveBeenCalledTimes(1);
    expect(texts('.project .actions button')).toEqual(['Open']);
    expect(find(root, '.project [role=switch]').getAttribute('aria-label')).toBe(
      'Switch off Services',
    );

    await press('Open');
    expect(visit).toHaveBeenCalledWith('/project/services');
  });

  it.each([
    [403, 'Your account may no longer switch modules.'],
    [404, 'Services is no longer part of this installation. The list was reloaded.'],
    [0, 'Change not confirmed. Reload the modules before you try again.'],
  ])(
    'asks anew after a refused switch (%s): about the same module and about another one',
    async (status, refusal) => {
      const { root, api, texts, press } = await render({
        list: () => of(WITH_RECORDS),
        switch: () => throwError(() => new ApiError(status)),
      });
      const dialog = (): ParentNode => root.querySelector('bx-dialog') ?? root;
      const card = (id: string): ParentNode => root.querySelector(`#module-${id}`) ?? root;
      const asked = (): string[] => texts('h2, bx-alert .text, footer button', dialog());

      await press('Switch on', card('project_services'));
      await press('Switch on', dialog());
      expect(texts('bx-alert .text', dialog())).toEqual([refusal]);
      expect(texts('footer button', dialog())).not.toContain('Switch on');
      await press('Cancel', dialog());

      await press('Switch on', card('project_services'));
      expect(asked()).toEqual(['Switch on Services?', 'Cancel', 'Switch on']);
      await press('Cancel', dialog());

      await press('Switch off', card('project_records'));
      expect(asked()).toEqual(['Switch off Records?', 'Cancel', 'Switch off']);
      expect(api.switch).toHaveBeenCalledTimes(1);
      // each refusal has the list read again once: at the answer, or on leaving when nobody knows the answer
      expect(api.list).toHaveBeenCalledTimes(2);
    },
  );

  describe('with an answer that arrives after the dialog was closed', () => {
    async function closedWhileSwitching() {
      const answer = new Subject<readonly AdminModule[]>();
      const page = await render({ list: () => of(WITH_RECORDS), switch: () => answer });
      const dialog = (): ParentNode => page.root.querySelector('bx-dialog') ?? page.root;
      const card = (id: string): ParentNode =>
        page.root.querySelector(`#module-${id}`) ?? page.root;
      const asked = (): string[] => page.texts('h2, bx-alert .text, footer button', dialog());

      await page.press('Switch on', card('project_services'));
      await page.press('Switch on', dialog());
      await page.press('Cancel', dialog());

      return { ...page, answer, card, dialog, asked };
    }

    it('reads the list again when nobody knows the answer, and then asks anew', async () => {
      const { api, answer, card, asked, press, rendered } = await closedWhileSwitching();

      answer.error(new ApiError(0));
      await rendered();

      expect(api.list).toHaveBeenCalledTimes(2);
      await press('Switch on', card('project_services'));
      expect(asked()).toEqual(['Switch on Services?', 'Cancel', 'Switch on']);
    });

    it('tells the page about the switch and leaves the question about another module alone', async () => {
      const { root, answer, card, asked, press, rendered, texts } = await closedWhileSwitching();
      const toast = jest.spyOn(TestBed.inject(ToastService), 'show');

      await press('Switch off', card('project_records'));
      answer.next(
        WITH_RECORDS.map(module =>
          module.id === 'project_services' ? { ...module, active: true } : module,
        ),
      );
      answer.complete();
      await rendered();

      expect(toast).toHaveBeenCalledWith('Services is on.', { kind: 'success', snackbar: true });
      expect(texts('.state', card('project_services'))).toEqual(['On']);
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
      expect(asked()).toEqual(['Switch off Records?', 'Cancel', 'Switch off']);
    });

    it('closes the question it reopened about the same module once the switch is known', async () => {
      const { root, answer, card, press, rendered, texts } = await closedWhileSwitching();
      const open = (): boolean => root.querySelector('dialog')?.hasAttribute('open') === true;

      await press('Switch on', card('project_services'));
      const reopened = open();
      answer.next(
        WITH_RECORDS.map(module =>
          module.id === 'project_services' ? { ...module, active: true } : module,
        ),
      );
      answer.complete();
      await rendered();

      expect([reopened, open()]).toEqual([true, false]);
      expect(texts('.state', card('project_services'))).toEqual(['On']);
    });

    it('reads the list again after a refusal and shows it in no other question', async () => {
      const { api, answer, card, asked, press, rendered } = await closedWhileSwitching();

      await press('Switch off', card('project_records'));
      answer.error(new ApiError(403));
      await rendered();

      expect(api.list).toHaveBeenCalledTimes(2);
      expect(asked()).toEqual(['Switch off Records?', 'Cancel', 'Switch off']);
    });
  });

  it('confirms comments privacy on the shared Modules page and refreshes the session', async () => {
    const comments: AdminModule = {
      id: 'comments',
      core: false,
      available: true,
      active: false,
      default: false,
      origin: 'starter',
    };
    const { root, api, press, session } = await render({
      list: () => of([comments]),
      switch: () => of([{ ...comments, active: true }]),
    });
    const card = root.querySelector('#module-comments');
    if (card === null) throw new Error('Comments module card missing');
    expect(card.querySelector('[role="heading"]')?.textContent?.trim()).toBe('Comments');
    expect(card.querySelector('[role=switch]')?.getAttribute('aria-label')).toBe(
      'Switch on Comments',
    );
    await press('Switch on', card);
    const dialog = root.querySelector('bx-dialog');
    if (dialog === null) throw new Error('Module confirmation missing');
    expect(dialog.textContent).toContain(
      'Guest e-mail addresses stay until you delete the comment.',
    );
    expect(api.switch).not.toHaveBeenCalled();
    await press('Cancel', dialog);
    expect(api.switch).not.toHaveBeenCalled();
    await press('Switch on', card);
    await press('Switch on', dialog);
    expect(api.switch).toHaveBeenCalledWith('comments', true);
    expect(session.load).toHaveBeenCalledTimes(1);
    expect(root.querySelector('#module-comments .state')?.textContent?.trim()).toBe('On');
  });

  it('adopts command state immediately and waits for the refreshed session before offering final navigation', async () => {
    const { root, session, press, rendered } = await render();
    let finish = (_value: null): void => undefined;
    session.load.mockReturnValueOnce(
      new Promise<null>(resolve => {
        finish = resolve;
      }),
    );
    const services = root.querySelector('#module-project_services') ?? root;
    await press('Switch on', services);
    const dialog = root.querySelector('bx-dialog') ?? root;
    const confirm = [...dialog.querySelectorAll('button')].find(
      button => button.textContent?.trim() === 'Switch on',
    );
    if (confirm === undefined) throw new Error('Confirmation missing');
    confirm.click();
    await Promise.resolve();
    expect(TestBed.inject(ModuleState).active('project_services')).toBe(true);
    expect(services.querySelector('.state')?.textContent?.trim()).toBe('Off');
    expect(services.textContent).not.toContain('Open');
    finish(null);
    await rendered();
    expect(services.querySelector('.state')?.textContent?.trim()).toBe('On');
    expect(services.textContent).toContain('Open');
  });

  it('is read-only without modules.write: the cards and facts, a note, no switch', async () => {
    const { texts } = await render({ permissions: [] });

    expect(texts('bx-alert .text')).toEqual(['Only administrators switch modules']);
    expect(texts('.modules dt')).toHaveLength(30);
    expect(texts('.modules [role=switch]')).toEqual([]);
  });

  it('offers to try again when the list cannot be loaded, and says so when no module is optional', async () => {
    const failed = await render({ list: () => throwError(() => new ApiError(503)) });

    expect(failed.texts('bx-error-state [role="heading"]')).toEqual([
      'The modules could not be loaded',
    ]);
    await failed.press('Try again');
    expect(failed.api.list).toHaveBeenCalledTimes(2);

    TestBed.resetTestingModule();
    const core = FAKE_MODULES.filter(module => module.core);
    const empty = await render({ list: () => of(core) });

    expect(empty.texts('bx-empty-state [role="heading"]')).toEqual(['No optional modules']);
    expect(empty.texts('.platform .state')).toEqual(['On', 'On', 'On', 'On']);
  });
});

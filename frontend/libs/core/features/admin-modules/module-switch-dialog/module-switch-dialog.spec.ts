import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type AdminModule, ApiError, ModulesAdminApi } from '@basic/api';
import { FAKE_MODULES } from '@basic/api/fake';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { type Observable, of, throwError } from 'rxjs';

import { polyfillDialog } from '../../../testing/dialog';
import { frame } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { type ModuleCard, moduleCards } from '../modules-data';

import { ModuleSwitchDialog } from './module-switch-dialog';

const SERVICES = {
  name: 'Services',
  purpose: 'The services the agency runs.',
  facts: { website: 'Nothing.', admin: 'The page Services.', mail: 'No e-mails.', data: 'None.' },
};

function card(active: boolean): ModuleCard {
  const module: AdminModule = {
    id: 'project_services',
    core: false,
    available: true,
    active,
    default: false,
    origin: 'project',
  };
  const [services] = moduleCards([module], () => true);

  if (services === undefined) throw new Error('The fixture module has no card.');

  return services;
}

describe('ModuleSwitchDialog', () => {
  beforeAll(polyfillDialog);

  async function render(
    active: boolean,
    answer: () => Observable<readonly AdminModule[]> = () => of(FAKE_MODULES),
    locale: Locale = 'en',
  ) {
    const api = { switch: jest.fn(answer) };

    TestBed.configureTestingModule({
      providers: [
        { provide: ModulesAdminApi, useValue: api },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    await TestBed.inject(AdminLanguage).choose(locale);
    TestBed.inject(TranslocoService).setTranslation({ project: { services: SERVICES } }, locale, {
      merge: true,
    });
    const fixture: ComponentFixture<ModuleSwitchDialog> =
      TestBed.createComponent(ModuleSwitchDialog);
    const switched = jest.fn();
    const stale = jest.fn();

    fixture.componentRef.setInput('card', card(active));
    fixture.componentRef.setInput('open', true);
    fixture.componentInstance.switched.subscribe(switched);
    fixture.componentInstance.stale.subscribe(stale);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const texts = (selector: string): string[] =>
      [...root.querySelectorAll(selector)].map(node => node.textContent?.trim() ?? '');
    const press = async (label: string): Promise<void> => {
      const button = [...root.querySelectorAll('button')].find(
        item => item.textContent?.trim() === label,
      );

      button?.click();
      await settle(fixture);
      // a notice that appears later fills its live region one frame after it is in the page
      await frame();
      fixture.detectChanges();
    };

    return { fixture, root, api, switched, stale, texts, press };
  }

  it('explains the Blog cascade and counts both switches before sending anything', async () => {
    const { fixture, api, texts } = await render(true);
    const list = FAKE_MODULES.map(item =>
      item.id === 'comments'
        ? { ...item, active: true, available: true, requires: ['blog'] }
        : item,
    );
    fixture.componentRef.setInput('modules', list);
    fixture.componentRef.setInput(
      'card',
      moduleCards(list, () => true).find(row => row.id === 'blog'),
    );
    await settle(fixture);
    expect(texts('dt')).toEqual(['Leaves the site', 'Leaves the admin', 'Kept']);
    expect(texts('dd').at(-1)).toContain('Blog first, then Comments');
    expect(texts('footer button')).toEqual(['Cancel', 'Switch off 2 modules']);
    expect(api.switch).not.toHaveBeenCalled();
  });

  it('shows literal local privacy text and host names before acknowledging the disclosure', async () => {
    const { fixture, root, api, texts, press } = await render(false);
    const disclosure = {
      version: 'reviewed',
      texts: { de: 'Datenschutz', en: '## Policy <img src=x>' },
      providers: ['a.example.org', 'b.example.org'],
    };
    fixture.componentRef.setInput('card', { ...card(false), disclosure });
    await settle(fixture);
    expect(texts('dd').slice(-2)).toEqual(['a.example.org, b.example.org', disclosure.texts.en]);
    expect(root.querySelector('dd img')).toBeNull();
    expect(api.switch).not.toHaveBeenCalled();
    await press('Switch on');
    expect(api.switch).toHaveBeenCalledWith('project_services', true, false, 'reviewed');
  });

  it('uses the offered language when the admin language is unavailable and cancels without a write', async () => {
    const { fixture, api, texts, press } = await render(false);
    const disclosure = { version: 'reviewed', texts: { de: 'Datenschutz' }, providers: [] };
    fixture.componentRef.setInput('card', { ...card(false), disclosure });
    await settle(fixture);
    expect(texts('dd').at(-1)).toBe('Datenschutz');
    await press('Cancel');
    expect(api.switch).not.toHaveBeenCalled();
  });

  it('names what switching on adds before anything is switched', async () => {
    const { root, api, texts } = await render(false);

    const described = root.querySelector('dialog')?.getAttribute('aria-describedby') ?? '';

    expect(root.querySelector('h2')?.textContent).toBe('Switch on Services?');
    expect(texts('.content > p')).toEqual(['Any data you kept is available again immediately.']);
    expect(root.querySelector(`[id="${described}"]`)?.textContent.trim()).toBe(
      'Any data you kept is available again immediately.',
    );
    expect(texts('dt')).toEqual([
      'On the website',
      'In the admin area',
      'E-mails and schedule',
      'Third parties',
      'Privacy policy',
    ]);
    expect(texts('dd')).toEqual([
      'Nothing.',
      'The page Services.',
      'No e-mails.',
      'This module sends no data to third parties.',
      'This module adds nothing to the privacy policy.',
    ]);
    expect(texts('footer button')).toEqual(['Cancel', 'Switch on']);
    expect(api.switch).not.toHaveBeenCalled();
  });

  it('says first that switching off deletes nothing, then what keeps running and that the data stays', async () => {
    const { texts } = await render(true);

    expect(texts('.content > p')).toEqual([
      'Switching off deletes nothing. This takes effect at once:',
    ]);
    expect(texts('dt').slice(-2)).toEqual(['Keeps running', 'Data']);
    expect(texts('dd').slice(-2)).toEqual([
      'Nothing. This module holds no personal data.',
      'None.',
    ]);
    expect(texts('footer button')).toEqual(['Cancel', 'Switch off']);
  });

  it('switches on confirmation, hands the new list to the page and closes', async () => {
    const { fixture, api, switched, press } = await render(false);

    await press('Switch on');

    expect(api.switch).toHaveBeenCalledWith('project_services', true);
    expect(switched).toHaveBeenCalledWith({ card: card(false), modules: FAKE_MODULES });
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it.each([
    [0, undefined, 'Change not confirmed. Reload the modules before you try again.'],
    [0, 'mutation_timeout', 'Change not confirmed. Reload the modules before you try again.'],
    [503, undefined, 'Change not confirmed. Reload the modules before you try again.'],
  ])(
    'after an answer that did not arrive (%s) asks to reload before a second try',
    async (status, code, text) => {
      const { fixture, stale, switched, texts, press } = await render(false, () =>
        throwError(() => new ApiError(status, { code })),
      );

      await press('Switch on');

      expect(texts('bx-alert .text')).toEqual([text]);
      expect(texts('footer button')).toEqual(['Cancel', 'Reload modules']);
      expect([switched.mock.calls.length, stale.mock.calls.length]).toEqual([0, 0]);

      await press('Reload modules');

      expect(stale).toHaveBeenCalledTimes(1);
      expect(fixture.componentInstance.open()).toBe(false);
    },
  );

  it('has the list read again when it is left without an answer, by Cancel as well', async () => {
    const { stale, press } = await render(false, () => throwError(() => new ApiError(0)));

    await press('Switch on');
    await press('Cancel');

    expect(stale).toHaveBeenCalledTimes(1);
  });

  it.each([
    [404, 'Services is no longer part of this installation. The list was reloaded.'],
    [403, 'Your account may no longer switch modules.'],
  ])('explains a refusal (%s), reloads the list and leaves only Cancel', async (status, text) => {
    const { stale, texts, press } = await render(true, () =>
      throwError(() => new ApiError(status)),
    );

    await press('Switch off');

    expect(texts('bx-alert .text')).toEqual([text]);
    expect(texts('footer button')).toEqual(['Cancel']);
    expect(stale).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['module_core', 'This core module is always on and cannot be switched off. Nothing changed.'],
    ['module_content_model_v4_required', 'This module requires content model v4. Nothing changed.'],
    ['module_blog_required', 'Switch on Blog before activating this module. Nothing changed.'],
    [
      'state_conflict',
      'This module cannot be switched in the current website configuration. Nothing changed.',
    ],
    [
      'private-server-diagnostic',
      'This module cannot be switched in the current website configuration. Nothing changed.',
    ],
    [
      'toString',
      'This module cannot be switched in the current website configuration. Nothing changed.',
    ],
    [
      undefined,
      'This module cannot be switched in the current website configuration. Nothing changed.',
    ],
  ])(
    'explains a definite module conflict (%s) without exposing server text or retrying',
    async (code, text) => {
      const { fixture, stale, switched, texts, press, api } = await render(false, () =>
        throwError(() => new ApiError(409, { code })),
      );
      await press('Switch on');
      expect(texts('bx-alert .text')).toEqual([text]);
      expect(texts('footer button')).toEqual(['Cancel']);
      expect(switched).not.toHaveBeenCalled();
      expect(stale).not.toHaveBeenCalled();
      await press('Cancel');
      expect(fixture.componentInstance.open()).toBe(false);
      expect(stale).not.toHaveBeenCalled();
      expect(api.switch).toHaveBeenCalledTimes(1);
    },
  );

  it('shows the wait of a rate limit and keeps the switch for the next try', async () => {
    const { root, texts, press } = await render(false, () =>
      throwError(() => new ApiError(429, { retryAfter: 90 })),
    );

    await press('Switch on');

    expect(root.querySelector('bx-rate-limit-notice')?.textContent).toContain(
      '1 minute, 30 seconds',
    );
    expect(texts('footer button')).toEqual(['Cancel', 'Switch on']);
  });

  it.each(SUPPORTED_LOCALES)(
    'renders every conflict reason from the catalogue in %s',
    async locale => {
      const reasons = [
        { code: 'module_core', key: 'admin.modules.dialog.core' },
        {
          code: 'module_content_model_v4_required',
          key: 'admin.modules.dialog.contentModelV4Required',
        },
        { code: 'module_blog_required', key: 'admin.modules.dialog.blogRequired' },
        { code: 'state_conflict', key: 'admin.modules.dialog.conflict' },
        { code: 'private-server-diagnostic', key: 'admin.modules.dialog.conflict' },
      ];
      let code = '';
      const { fixture, texts, press } = await render(
        false,
        () => throwError(() => new ApiError(409, { code })),
        locale,
      );
      const translation = TestBed.inject(TranslocoService);
      const switchOn = translation.translate('admin.modules.switchOn');
      const cancel = translation.translate('admin.modules.cancel');
      const translate = jest.spyOn(translation, 'translate');

      for (const reason of reasons) {
        code = reason.code;
        translate.mockClear();
        await press(switchOn);
        expect(translate.mock.calls.map(([key]) => key)).toContain(reason.key);
        const text = translation.translate<string>(reason.key, {}, locale);
        expect(text.trim()).not.toBe('');
        expect(text).not.toBe(reason.key);
        expect(texts('bx-alert .text')).toEqual([text]);
        await press(cancel);
        fixture.componentInstance.open.set(true);
        await settle(fixture);
      }
    },
  );
});

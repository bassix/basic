import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ApiError, ProjectModuleApi } from '@basic/api';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from '@project/site';
import { type Observable, of, throwError } from 'rxjs';

import { ServicesPage } from './services-page';

interface ProjectTexts {
  services: {
    count: { one: string; other: string };
    unavailable: { title: string };
  };
}

const service = (name: string, area: string, status: string): Record<string, string> => ({
  name,
  area,
  status,
  purpose: `${name} purpose`,
  place: 'Server',
  address: 'example.org',
  documentation: 'docs/project',
  nextStep: 'None',
});
const ITEMS = [
  service('Website', 'Web', 'live'),
  service('Newsletter', 'Web', 'planned'),
  service('Backups', 'Operations', 'live'),
];

describe('ServicesPage', () => {
  async function render(answer: () => Observable<unknown> = () => of({ items: ITEMS })) {
    const api = { get: jest.fn(answer) };
    const catalogue = (await import(`../../../i18n/${SITE_DEFAULT_LOCALE}/admin.json`)) as {
      default: ProjectTexts;
    };
    const texts = catalogue.default;

    TestBed.configureTestingModule({
      providers: [
        { provide: ProjectModuleApi, useValue: api },
        provideTransloco({
          config: { availableLangs: [...SITE_LOCALES], defaultLang: SITE_DEFAULT_LOCALE },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    await TestBed.inject(AdminLanguage).choose(SITE_DEFAULT_LOCALE);
    TestBed.inject(TranslocoService).setTranslation({ project: texts }, SITE_DEFAULT_LOCALE, {
      merge: true,
    });
    const fixture: ComponentFixture<ServicesPage> = TestBed.createComponent(ServicesPage);
    const settle = async (): Promise<void> => {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise(resolve => setTimeout(resolve));
      fixture.detectChanges();
    };

    await settle();
    const root = fixture.nativeElement as HTMLElement;
    const names = (): string[] =>
      [...root.querySelectorAll('tbody tr')].map(
        row => row.querySelector('th, td')?.textContent?.trim() ?? '',
      );
    const choose = async (index: number, value: string): Promise<void> => {
      const select = root.querySelectorAll('select')[index];

      if (select === undefined) throw new Error(`no filter ${String(index)}`);
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await settle();
    };

    return { root, api, names, choose, texts };
  }

  it('reads the list from the module and shows a row per service', async () => {
    const { root, api, names, texts } = await render();

    expect(api.get).toHaveBeenCalledWith('services');
    expect(names()).toEqual(['Website', 'Newsletter', 'Backups']);
    expect(root.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      texts.services.count.other.replace('{{count}}', '3'),
    );
  });

  it('filters by area and by status', async () => {
    const { names, choose } = await render();

    await choose(0, 'Web');
    expect(names()).toEqual(['Website', 'Newsletter']);

    await choose(1, 'live');
    expect(names()).toEqual(['Website']);
  });

  it('counts in the plural form of the language', async () => {
    const { root, choose, texts } = await render();

    await choose(0, 'Web');
    await choose(1, 'live');

    expect(root.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      texts.services.count.one.replace('{{count}}', '1'),
    );
  });

  it('says so when the list cannot be loaded', async () => {
    const { root, texts } = await render(() => throwError(() => new ApiError(503)));

    expect(root.querySelector('bx-error-state [role="heading"]')?.textContent?.trim()).toBe(
      texts.services.unavailable.title,
    );
  });
});

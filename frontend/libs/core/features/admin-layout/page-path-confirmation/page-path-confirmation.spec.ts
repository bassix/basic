import { TestBed } from '@angular/core/testing';
import { AdminTranslationLoader } from '@basic/features/admin-language';
import { provideTransloco } from '@jsverse/transloco';

import { polyfillDialog } from '../../../testing/dialog';
import { settle } from '../../../testing/settle';
import { useLanguage } from '../../../testing/texts';

import { PagePathConfirmation } from './page-path-confirmation';

beforeAll(polyfillDialog);

it('renders complete server paths once and cancels on destruction without reopening', async () => {
  TestBed.configureTestingModule({
    imports: [PagePathConfirmation],
    providers: [
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await useLanguage('en');
  const fixture = TestBed.createComponent(PagePathConfirmation);
  const pending = fixture.componentInstance.confirm([
    { locale: 'en', from: '/en/old', to: '/en/group/new' },
    { locale: 'de', from: '/de/bisher', to: null },
  ]);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  expect([...root.querySelectorAll('code')].map(node => node.textContent)).toEqual([
    '/en/old',
    '/en/group/new',
    '/de/bisher',
  ]);
  fixture.destroy();
  await expect(pending).resolves.toBe(false);
  await expect(fixture.componentInstance.confirm([])).resolves.toBe(false);
});

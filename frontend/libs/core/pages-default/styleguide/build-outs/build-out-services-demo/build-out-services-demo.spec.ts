import { TestBed } from '@angular/core/testing';
import english from '@basic/i18n/en/styleguide.json';
import french from '@basic/i18n/fr/styleguide.json';
import { TranslocoService, type Translation } from '@jsverse/transloco';
import { Subject, of } from 'rxjs';

import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../../styleguide-texts';

import { BuildOutServicesDemo } from './build-out-services-demo';
import { type ServiceExample, ServicesFixture } from './services-fixture';

it('retains filters and refreshes their language even when the service column label stays equal', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage();
  const texts = TestBed.inject(TranslocoService);
  texts.setTranslation({ styleguide: english }, 'en', { merge: true });
  const fixture = TestBed.createComponent(BuildOutServicesDemo);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const [area, status] = root.querySelectorAll('select');
  if (!area || !status) throw new Error('Missing service filters');
  const choose = async (select: HTMLSelectElement, label: string): Promise<void> => {
    const option = [...select.options].find(item => item.textContent?.trim() === label);
    if (!option) throw new Error('Missing filter option: ' + label);
    select.value = option.value;
    select.dispatchEvent(new Event('change'));
    await settle(fixture);
  };
  await choose(status, 'Live');
  expect(root.querySelectorAll('tbody tr')).toHaveLength(2);
  await choose(area, 'Operations');
  expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
  await useLanguage('fr');
  texts.setTranslation({ styleguide: french }, 'fr', { merge: true });
  await settle(fixture);
  expect(status.selectedOptions[0]?.textContent?.trim()).toBe('Actif');
  expect(area.selectedOptions[0]?.textContent?.trim()).toBe(
    french.buildOuts.services.rows.backups.area,
  );
  expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(root.querySelector('tbody')?.textContent).toContain(
    french.buildOuts.services.rows.backups.name,
  );
  await choose(area, french.buildOuts.services.filter.all);
  expect(root.querySelectorAll('tbody tr')).toHaveLength(2);
});

it('keeps failure local, displays its error and retries the finite inventory', async () => {
  const pending = new Subject<readonly ServiceExample[]>();
  const load = jest
    .fn()
    .mockReturnValueOnce(pending)
    .mockReturnValue(of([{ id: 'website', area: 'web', status: 'live' }]));
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  TestBed.overrideComponent(BuildOutServicesDemo, {
    set: { providers: [{ provide: ServicesFixture, useValue: { load } }] },
  });
  await useLanguage();
  TestBed.inject(TranslocoService).setTranslation({ styleguide: english }, 'en', { merge: true });
  const fixture = TestBed.createComponent(BuildOutServicesDemo);
  fixture.detectChanges();
  TestBed.tick();
  fixture.detectChanges();
  expect(load).toHaveBeenCalledTimes(1);
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('bx-skeleton')).not.toBeNull();
  expect(root.querySelector('bx-table')).toBeNull();
  pending.error(new Error('Example unavailable'));
  await settle(fixture);
  expect(root.querySelector('bx-error-state')?.textContent).toContain(
    'The services could not be loaded',
  );
  const retry = root.querySelector<HTMLButtonElement>('bx-error-state button');
  retry?.click();
  await settle(fixture);
  expect(root.querySelector('bx-error-state')).toBeNull();
  expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(load).toHaveBeenCalledTimes(2);
});

it('refreshes cached columns, filters and rows when scoped texts arrive after the first render', async () => {
  const loader = typeof STYLEGUIDE_SCOPE === 'object' ? STYLEGUIDE_SCOPE.loader : undefined;
  if (!loader) throw new Error('Missing style guide loader');
  let complete: (texts: Translation) => void = () => {
    throw new Error('Missing delayed loader');
  };
  const pending = new Promise<Translation>(resolve => {
    complete = resolve;
  });
  const delayed = jest.spyOn(loader, 'en').mockReturnValue(pending);
  try {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage();
    const fixture = TestBed.createComponent(BuildOutServicesDemo);
    fixture.detectChanges();
    TestBed.tick();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    complete(english);
    await settle(fixture);
    expect(root.textContent).not.toContain('styleguide.');
    expect(root.querySelector('thead')?.textContent).toContain('Service');
    expect(root.querySelector('tbody')?.textContent).toContain('Website');
    expect(root.querySelector('select option')?.textContent).toContain('All');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('3 services');
  } finally {
    complete(english);
    delayed.mockRestore();
  }
});

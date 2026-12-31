import { TestBed } from '@angular/core/testing';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';

import { settle } from '../../../../../testing/settle';
import { publicationTime } from '../publication-time';

import { VisibilityPeriod } from './visibility-period';

async function open(from: string | null = null, until: string | null = null) {
  TestBed.configureTestingModule({
    imports: [VisibilityPeriod],
    providers: [
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).follow('en');
  const fixture = TestBed.createComponent(VisibilityPeriod);
  fixture.componentRef.setInput('from', from);
  fixture.componentRef.setInput('until', until);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const field = (side: string): HTMLInputElement => {
    const input = root.querySelector<HTMLInputElement>(`.${side} input`);
    if (input === null) throw new Error(`Missing ${side}`);
    return input;
  };
  return { fixture, root, field };
}

it('opens and removes the optional period with keyboard focus and clears both instants', async () => {
  const { fixture, root, field } = await open();
  expect(root.textContent).toContain('No time limit');
  root.querySelector('button')?.click();
  await settle(fixture);
  expect(root.ownerDocument.activeElement).toBe(field('from'));
  field('from').value = '2031-11-18T09:00';
  field('from').dispatchEvent(new Event('input', { bubbles: true }));
  expect(fixture.componentInstance.from()).toBe(
    new Date(2031, 10, 18, 9).toISOString().replace('.000Z', 'Z'),
  );
  await settle(fixture);
  root.querySelector('button')?.click();
  await settle(fixture);
  expect(fixture.componentInstance.from()).toBeNull();
  expect(fixture.componentInstance.until()).toBeNull();
  expect(root.ownerDocument.activeElement).toBe(root.querySelector('button'));
});

it('refuses reversed and incomplete input, names the error and focuses the invalid field', async () => {
  const { fixture, root, field } = await open('2031-11-18T09:00:00Z', '2031-11-18T09:00:00Z');
  expect(field('from').value).toBe(publicationTime('2031-11-18T09:00:00Z').slice(0, 16));
  expect(fixture.componentInstance.validate()).toBe(false);
  await settle(fixture);
  expect(root.textContent).toContain('Choose a time after "Visible from".');
  expect(root.ownerDocument.activeElement).toBe(field('until'));
  fixture.componentRef.setInput('until', null);
  Object.defineProperty(field('from'), 'validity', {
    configurable: true,
    value: { badInput: true },
  });
  field('from').dispatchEvent(new Event('input', { bubbles: true }));
  Object.defineProperty(field('from'), 'validity', { value: { badInput: false } });
  expect(fixture.componentInstance.validate()).toBe(false);
  await settle(fixture);
  expect(field('from').getAttribute('aria-invalid')).toBe('true');
  expect(root.textContent).toContain('Enter a valid date and time.');
});

it('allows a past end, explains the block consequence and disables every control', async () => {
  const { fixture, root } = await open(null, '2000-01-01T09:00:00Z');
  fixture.componentRef.setInput('subject', 'block');
  fixture.componentRef.setInput('disabled', true);
  await settle(fixture);
  expect(fixture.componentInstance.validate()).toBe(true);
  expect(root.textContent).toContain('once the page is published');
  expect(root.textContent).toContain(Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(
    [...root.querySelectorAll('input, button')].every(
      control => (control as HTMLInputElement).disabled,
    ),
  ).toBe(true);
});

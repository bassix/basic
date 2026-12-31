import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DateAdapter } from '@angular/material/core';
import { MatDatepickerIntl } from '@angular/material/datepicker';
import { By } from '@angular/platform-browser';
import { INTL_LOCALES } from '@basic/i18n';
import de from '@basic/i18n/de/core.json';
import en from '@basic/i18n/en/core.json';
import {
  TranslocoService,
  type TranslocoLoader,
  type Translation,
  provideTransloco,
} from '@jsverse/transloco';

import { find } from '../../testing/dom';
import { FormFieldWrapper } from '../form-field/form-field';

import { DateField } from './date-field';

@Component({
  imports: [DateField, FormFieldWrapper],
  template: `<bx-form-field label="Date" hint="Choose a date">
    <bx-date-field [(value)]="value" [min]="min()" [max]="max()" [disabled]="disabled()" />
  </bx-form-field>`,
})
class Host {
  public readonly value = signal('2026-11-19');
  public readonly min = signal('');
  public readonly max = signal('');
  public readonly disabled = signal(false);
}

class Texts implements TranslocoLoader {
  public getTranslation(lang: string): Promise<Translation> {
    return Promise.resolve(lang === 'de' ? de : en);
  }
}

async function render() {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: ['en', 'de'], defaultLang: 'en', reRenderOnLangChange: true },
        loader: Texts,
      }),
    ],
  });
  const transloco = TestBed.inject(TranslocoService);
  transloco.setTranslation(en, 'en');
  transloco.setTranslation(de, 'de');
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const field = find<HTMLInputElement>(root, 'input');
  const type = async (value: string): Promise<void> => {
    field.value = value;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return { fixture, root, field, type, transloco, host: fixture.componentInstance };
}

describe('DateField', () => {
  it('reserves the calendar touch target inside the editor while the input can shrink', () => {
    const styles = readFileSync(join(__dirname, 'date-field.scss'), 'utf8');
    expect(styles).toMatch(/\.editor \{\s*@apply flex [^;]*border /);
    expect(styles).toMatch(
      /mat-datepicker-toggle \{\s*@apply size-10 min-h-admin-control-small min-w-admin-control-small shrink-0/,
    );
    expect(styles).toMatch(/\.control \{\s*@apply [^;]*min-w-0 flex-1/);
  });

  it('parses the displayed day/month/year in all seven locales without accepting rolled-over ISO dates', async () => {
    const { fixture } = await render();
    const adapter = fixture.debugElement
      .query(By.directive(DateField))
      .injector.get<DateAdapter<Date>>(DateAdapter);
    for (const locale of Object.values(INTL_LOCALES)) {
      adapter.setLocale(locale);
      const text = new Intl.DateTimeFormat(locale, {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(new Date(2028, 1, 29));
      const date = adapter.parse(text, null);
      expect([date?.getFullYear(), date?.getMonth(), date?.getDate()]).toEqual([2028, 1, 29]);
    }
    for (const value of [
      '2026-02-29',
      '2026-02-31',
      '2026-13-01',
      '0000-01-01',
      '2026-11-19T00:00:00Z',
      '',
    ]) {
      expect(adapter.deserialize(value)).toBeNull();
    }
  });

  it('follows the active locale for display, parsing and calendar labels, keeping the ISO date', async () => {
    const { fixture, field, transloco, host, type } = await render();
    expect(field.value).toBe('19/11/2026');
    expect(field.placeholder).toBe('dd/mm/yyyy');
    expect(field.labels?.[0]?.textContent).toContain('Date');
    const descriptions = (field.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map(
        id =>
          (fixture.nativeElement as HTMLElement).querySelector('[id="' + id + '"]')?.textContent,
      );
    expect(descriptions).toEqual(['Choose a date', 'Format: dd/mm/yyyy']);
    await type('20/11/2026');
    expect(host.value()).toBe('2026-11-20');
    transloco.setActiveLang('de');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(field.value).toBe('20.11.2026');
    expect(field.placeholder).toBe('TT.MM.JJJJ');
    expect((fixture.nativeElement as HTMLElement).querySelector('.sr-only')?.textContent).toBe(
      'Format: TT.MM.JJJJ',
    );
    const intl = fixture.debugElement
      .query(By.directive(DateField))
      .injector.get(MatDatepickerIntl);
    expect(intl.openCalendarLabel).toBe('Kalender öffnen');
    expect(intl.formatYearRangeLabel('2000', '2023')).toBe('2000 bis 2023');
    await type('21.11.2026');
    expect(host.value()).toBe('2026-11-21');
    await type('');
    expect(host.value()).toBe('');
    expect(TestBed.inject(DateAdapter, null)).toBeNull();
  });

  it('does not emit invalid or out-of-range dates and forwards disabled', async () => {
    const { fixture, field, host, type } = await render();
    host.min.set('2026-11-01');
    host.max.set('2026-11-30');
    fixture.detectChanges();
    for (const value of ['31/02/2026', '20/11/26', '2026-11-20', '01/12/2026', '31/10/2026']) {
      await type(value);
      expect(host.value()).toBe('2026-11-19');
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect((fixture.nativeElement as HTMLElement).querySelector('.error')?.textContent).toBe(
        ['01/12/2026', '31/10/2026'].includes(value)
          ? 'The start date must be on or before the end date.'
          : 'Enter a valid date in the indicated format.',
      );
      expect(field.getAttribute('aria-describedby')).toContain('-date-error');
    }
    await type('30/11/2026');
    expect(host.value()).toBe('2026-11-30');
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('.error')).toBeNull();
    host.disabled.set(true);
    fixture.detectChanges();
    expect(field.disabled).toBe(true);
    expect(
      find<HTMLButtonElement>(fixture.nativeElement as HTMLElement, 'mat-datepicker-toggle button')
        .disabled,
    ).toBe(true);
  });

  it('clears invalid text, errors and the bound value even when the value is already empty', async () => {
    const { fixture, root, host, field, type } = await render();
    const editor = fixture.debugElement.query(By.directive(DateField))
      .componentInstance as DateField;
    host.max.set('2026-11-30');
    for (const [value, typed] of [
      ['2026-11-19', '31/02/2026'],
      ['', '31/02/2026'],
      ['', '01/12/2026'],
    ] as const) {
      host.value.set(value);
      fixture.detectChanges();
      await type(typed);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      editor.clear();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(host.value()).toBe('');
      expect(field.value).toBe('');
      expect(editor.valid()).toBe(true);
      expect(root.querySelector('.error')).toBeNull();
      expect(field.getAttribute('aria-invalid')).toBeNull();
      expect(field.getAttribute('aria-describedby')).not.toContain('-date-error');
    }
    await type('19/11/2026');
    expect(host.value()).toBe('2026-11-19');
  });

  it('opens only from a toggle click, inside a surrounding dialog instead of its scrolling body', async () => {
    const { fixture, root } = await render();
    const dialog = document.createElement('dialog');
    root.appendChild(dialog);
    dialog.appendChild(find<HTMLElement>(root, 'bx-form-field'));
    expect(document.querySelector('mat-datepicker-content')).toBeNull();
    find<HTMLButtonElement>(root, 'mat-datepicker-toggle button').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.querySelector('mat-datepicker-content')).not.toBeNull();
    expect(dialog.querySelector('.cdk-overlay-container mat-datepicker-content')).not.toBeNull();
  });
});

import { Component, type Provider, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';

import { FormatDate, FormatNumber } from './format';
import { TIMEZONE, provideTimezone } from './timezone';

@Component({
  imports: [FormatDate, FormatNumber],
  template: `<p id="date">{{ '2026-10-25T14:04:00Z' | bxDate }}</p>
    <p id="day">{{ '2026-07-14T22:30:00Z' | bxDate: 'date' }}</p>
    <p id="time">{{ '2026-10-25T14:04:00Z' | bxDate: 'time' }}</p>
    <p id="number">{{ 1234567.89 | bxNumber }}</p>
    <p id="percent">{{ 0.655 | bxNumber: { style: 'percent', maximumFractionDigits: 1 } }}</p>`,
})
class Host {}

function setup(timeZone?: string): ComponentFixture<Host> {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({ config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' } }),
      ...(timeZone === undefined ? [] : [{ provide: TIMEZONE, useValue: timeZone }]),
    ],
  });
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return fixture;
}

const text = (root: HTMLElement, id: string): string =>
  root.querySelector(`#${id}`)?.textContent ?? 'missing';

describe('date and number pipes', () => {
  it('show a UTC timestamp in Berlin with the 24-hour clock, and numbers in the language', () => {
    const root = setup().nativeElement as HTMLElement;

    expect(text(root, 'date')).toBe('25/10/2026, 15:04');
    expect(text(root, 'day')).toBe('15/07/2026');
    expect(text(root, 'time')).toBe('15:04');
    expect(text(root, 'number')).toBe('1,234,567.89');
    expect(text(root, 'percent')).toBe('65.5%');
  });

  it('follow the active language when it changes', () => {
    const fixture = setup();
    const root = fixture.nativeElement as HTMLElement;

    expect(text(root, 'date')).toBe('25/10/2026, 15:04');
    TestBed.inject(TranslocoService).setActiveLang('de');
    fixture.detectChanges();

    expect(text(root, 'date')).toBe('25.10.2026, 15:04');
    expect(text(root, 'number')).toBe('1.234.567,89');
    expect(text(root, 'percent')).toBe('65,5\u00A0%');
  });

  it('use the time zone that the application provides', () => {
    const root = setup('UTC').nativeElement as HTMLElement;

    expect(text(root, 'time')).toBe('14:04');
  });

  it('follow a reactive time zone source in an already-created view', () => {
    const zone = signal<string | undefined>(undefined);

    TestBed.configureTestingModule({
      providers: [
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        }),
        provideTimezone(() => zone),
      ],
    });
    const fixture = TestBed.createComponent(Host);
    const root = fixture.nativeElement as HTMLElement;

    fixture.detectChanges();

    expect(text(root, 'date')).toBe('25/10/2026, 15:04');
    expect(text(root, 'day')).toBe('15/07/2026');

    zone.set('UTC');
    fixture.detectChanges();

    expect(text(root, 'date')).toBe('25/10/2026, 14:04');
    expect(text(root, 'day')).toBe('14/07/2026');

    zone.set('Asia/Tokyo');
    fixture.detectChanges();

    expect(text(root, 'date')).toBe('25/10/2026, 23:04');
    expect(text(root, 'day')).toBe('15/07/2026');

    TestBed.inject(TranslocoService).setActiveLang('de');
    fixture.detectChanges();

    expect(text(root, 'date')).toBe('25.10.2026, 23:04');
    expect(text(root, 'day')).toBe('15.07.2026');

    zone.set(undefined);
    fixture.detectChanges();

    expect(text(root, 'date')).toBe('25.10.2026, 15:04');
    expect(text(root, 'day')).toBe('15.07.2026');
  });
});

describe('provideTimezone', () => {
  const zone = (provider: Provider): string => {
    TestBed.configureTestingModule({ providers: [provider] });

    return TestBed.inject(TIMEZONE);
  };

  it('provides a name, or the result of a function', () => {
    expect(zone(provideTimezone('Asia/Tokyo'))).toBe('Asia/Tokyo');
    TestBed.resetTestingModule();
    expect(zone(provideTimezone(() => 'America/New_York'))).toBe('America/New_York');
  });

  it.each([undefined, '', 'Mars/Olympus', 'not a zone'])(
    'falls back to Europe/Berlin for %p',
    value => {
      expect(zone(provideTimezone(value))).toBe('Europe/Berlin');
      TestBed.resetTestingModule();
      expect(zone(provideTimezone(() => value))).toBe('Europe/Berlin');
    },
  );

  it('shows the time of the provided zone in a template, not Berlin', () => {
    TestBed.configureTestingModule({
      providers: [
        provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
        provideTimezone(() => 'Asia/Tokyo'),
      ],
    });
    const fixture = TestBed.createComponent(Host);

    fixture.detectChanges();

    // 14:04 UTC is 15:04 in Berlin and 23:04 in Tokyo
    expect((fixture.nativeElement as HTMLElement).querySelector('#time')?.textContent).toBe(
      '23:04',
    );
  });
});

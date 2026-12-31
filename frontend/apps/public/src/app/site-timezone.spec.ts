import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationInitStatus, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SITE_REQUEST_TIMEOUT_MS, SiteApi } from '@basic/api';
import { FormatDate, Table, TIMEZONE, TIMEZONE_READER } from '@basic/components';

import { provideCoreTexts } from '../../../../libs/core/testing/texts';

import { provideSiteTimezone } from './site-timezone';

@Component({
  imports: [FormatDate, Table],
  template: `<span>{{ date | bxDate }}</span>
    <bx-table caption="Timestamp" [columns]="columns" [rows]="rows" />`,
})
class Host {
  protected readonly date = '2026-10-25T14:04:00Z';
  protected readonly columns = [
    { key: 'label', label: 'Label' },
    { key: 'date', label: 'Date', type: 'date' as const },
  ];
  protected readonly rows = [{ label: 'Example', date: this.date }];
}

/** The fallback as the components see it: the reactive reader and the formatted output, not only the string snapshot. */
function expectFallbackInConsumers(): void {
  expect(TestBed.inject(TIMEZONE)).toBe('Europe/Berlin');
  expect(TestBed.inject(TIMEZONE_READER)()).toBe('Europe/Berlin');
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(element.querySelector('span')?.textContent).toBe('25/10/2026, 15:04');
  expect(element.querySelector('bx-table time')?.textContent).toBe('25/10/2026, 15:04');
}

describe('public site timezone initialization', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideSiteTimezone(),
      ],
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('starts rendering immediately and updates existing date pipes and tables from the shared request', async () => {
    const initialization = TestBed.inject(ApplicationInitStatus);
    const http = TestBed.inject(HttpTestingController);

    await initialization.donePromise;
    expect(initialization.done).toBe(true);
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('span')?.textContent).toBe('25/10/2026, 15:04');
    TestBed.inject(SiteApi).get().subscribe();
    http.expectOne('/api/site').flush({ timezone: 'Asia/Tokyo' });
    await fixture.whenStable();

    expect(TestBed.inject(TIMEZONE)).toBe('Asia/Tokyo');
    expect(element.querySelector('span')?.textContent).toBe('25/10/2026, 23:04');
    expect(element.querySelector('bx-table time')?.textContent).toBe('25/10/2026, 23:04');
    TestBed.inject(SiteApi).get().subscribe();
    http.expectNone('/api/site');
  });

  it.each([undefined, '', 'Mars/Olympus'])(
    'falls back for a missing or invalid timezone: %s',
    async timezone => {
      const initialization = TestBed.inject(ApplicationInitStatus);
      TestBed.inject(HttpTestingController).expectOne('/api/site').flush({ timezone });
      await initialization.donePromise;
      expectFallbackInConsumers();
    },
  );

  it('keeps the page usable when the site API fails', async () => {
    const initialization = TestBed.inject(ApplicationInitStatus);
    TestBed.inject(HttpTestingController)
      .expectOne('/api/site')
      .flush({}, { status: 503, statusText: 'Unavailable' });
    await initialization.donePromise;
    expectFallbackInConsumers();
  });

  it('bounds the wait and cancels a stalled settings request', async () => {
    jest.useFakeTimers();
    try {
      const initialization = TestBed.inject(ApplicationInitStatus);
      const request = TestBed.inject(HttpTestingController).expectOne('/api/site');
      await jest.advanceTimersByTimeAsync(SITE_REQUEST_TIMEOUT_MS);
      await initialization.donePromise;
      expect(request.cancelled).toBe(true);
      expectFallbackInConsumers();
    } finally {
      jest.useRealTimers();
    }
  });
});

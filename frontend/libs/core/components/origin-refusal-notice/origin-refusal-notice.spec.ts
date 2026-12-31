import { PlatformLocation } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { OriginRefusal, provideApi, SiteApi } from '@basic/api';
import { of } from 'rxjs';

import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { OriginRefusalNotice } from './origin-refusal-notice';

describe('OriginRefusalNotice', () => {
  it('ignores a refusal from another host and a local permission denial', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideApi(), provideHttpClientTesting()],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(OriginRefusalNotice);
    for (const [url, code] of [
      ['https://foreign.test/api/login', 'origin_refused'],
      ['/api/login', 'forbidden'],
    ] as const) {
      TestBed.inject(HttpClient)
        .post(url, {})
        .subscribe({ error: () => undefined });
      TestBed.inject(HttpTestingController)
        .expectOne(url)
        .flush({ code, origin: 'https://forged.test' }, { status: 403, statusText: 'Forbidden' });
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('bx-alert, a')).toBeNull();
    }
    TestBed.inject(HttpTestingController).verify();
  });

  it.each([
    ['/en/contact', '/en/contact'],
    ['/de/reset?token=private#secret', '/de/reset'],
    ['/admin/en/login', '/admin/en/login'],
    ['//foreign.test/path', '//foreign.test/path'],
  ])('links to the canonical origin with only the browser path for %s', async (page, path) => {
    const origin = 'https://example.test';
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: SiteApi, useValue: { get: () => of({ blog: { origin } }) } },
      ],
    });
    await useLanguage();
    TestBed.inject(PlatformLocation).pushState(null, '', 'https://alternate.test' + page);
    const fixture = TestBed.createComponent(OriginRefusalNotice);
    TestBed.inject(OriginRefusal).record();
    fixture.detectChanges();
    const link = (fixture.nativeElement as HTMLElement).querySelector('a');
    expect(link?.getAttribute('href')).toBe(origin + path);
    expect(link?.textContent?.trim()).toBe(origin);
  });

  it.each([
    'https://example.test:10210',
    null,
    'ftp://example.test',
    'javascript:alert(1)',
    'https://user@evil.test',
  ])(
    'ignores a forged refusal address and uses only a canonical site origin (%s)',
    async origin => {
      TestBed.configureTestingModule({
        providers: [
          provideCoreTexts(),
          provideApi(),
          provideHttpClientTesting(),
          { provide: SiteApi, useValue: { get: () => of({ blog: { origin } }) } },
        ],
      });
      await useLanguage();
      const fixture = TestBed.createComponent(OriginRefusalNotice);
      const root = fixture.nativeElement as HTMLElement;
      fixture.detectChanges();
      expect(root.querySelector('[role="alert"]')).toBeNull();
      TestBed.inject(HttpClient)
        .post('/api/login', {})
        .subscribe({ error: () => undefined });
      TestBed.inject(HttpTestingController)
        .expectOne('/api/login')
        .flush(
          { code: 'origin_refused', origin: 'https://forged.test' },
          { status: 403, statusText: 'Forbidden' },
        );
      fixture.detectChanges();
      await fixture.whenStable();
      expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
      expect(document.activeElement).toBe(root);
      expect(root.textContent).not.toContain('forged.test');
      expect(root.querySelector('a')?.getAttribute('href') ?? null).toBe(
        origin === 'https://example.test:10210' ? origin + '/' : null,
      );
    },
  );
});

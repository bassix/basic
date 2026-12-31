import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import type { Provider } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  type AdminMe,
  AuthApi,
  type ContentSummary,
  HealthApi,
  HttpHealthApi,
  HttpMailAccountApi,
  HttpOutboxApi,
  MailAccountApi,
  type MediaSummary,
  OutboxApi,
} from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { of } from 'rxjs';

import { AdminDashboard } from './admin-dashboard';

let fixture: ComponentFixture<unknown>;

/**
 * Renders until the texts and answers are in the DOM. Not `settle`: its `whenStable` waits for the open requests of the
 * cards, which the spec answers itself.
 */
export async function update(): Promise<void> {
  for (let round = 0; round < 3; round++) {
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
  }
  fixture.detectChanges();
}
export let http: HttpTestingController;

export async function render(
  account: AdminMe,
  locale: Locale = 'en',
  providers: Provider[] = [],
): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      { provide: AuthApi, useValue: { me: () => of(account) } },
      ...providers,
      { provide: HealthApi, useClass: HttpHealthApi },
      { provide: OutboxApi, useClass: HttpOutboxApi },
      { provide: MailAccountApi, useClass: HttpMailAccountApi },
      provideTransloco({
        config: {
          availableLangs: [...SUPPORTED_LOCALES],
          defaultLang: 'en',
          reRenderOnLangChange: true,
        },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).choose(locale);
  await TestBed.inject(AdminSession).load();
  await TestBed.inject(AdminLanguage).choose(locale);
  http = TestBed.inject(HttpTestingController);
  fixture = TestBed.createComponent(AdminDashboard);
  await update();

  return fixture.nativeElement as HTMLElement;
}

export const sent = (url: string): TestRequest[] => http.match(request => request.url === url);
export const texts = (root: HTMLElement, selector: string): string[] =>
  Array.from(root.querySelectorAll(selector)).map(element => element.textContent?.trim() ?? '');

export async function answer(
  request: TestRequest | undefined,
  body: Parameters<TestRequest['flush']>[0],
  status = 200,
): Promise<void> {
  request?.flush(body, status === 200 ? {} : { status, statusText: 'Failed' });
  await update();
}

export const kpiHeadings = (root: HTMLElement): string[] =>
  texts(root, 'bx-admin-kpis bx-card [role="heading"]');

const COUNTS = { published: 4, draft: 2, scheduled: 0, expired: 6, notPlaced: 1 };
export const CONTENT_SUMMARY: ContentSummary = {
  pages: COUNTS,
  posts: { published: 9, draft: 3, scheduled: 5, expired: 0, notPlaced: 9 },
  truncated: false,
  recent: [
    {
      id: 'c1',
      kind: 'page',
      title: 'About us',
      publicationState: 'published',
      changedAt: '2026-11-10T08:00:00Z',
    },
  ],
};
export const MEDIA_SUMMARY: MediaSummary = {
  count: 12,
  bytes: 3 * 1024 * 1024,
  notReleased: 5,
  recent: [{ id: 'm1', filename: 'team.jpg', uploadedAt: '2026-11-09T10:00:00Z' }],
};
export const stats = (root: HTMLElement, tile: number): string[] =>
  Array.from(root.querySelectorAll('bx-admin-kpi-tile')[tile]?.querySelectorAll('.stat') ?? []).map(
    stat => {
      const value = stat.querySelector('dd')?.cloneNode(true) as HTMLElement | undefined;
      for (const hidden of value?.querySelectorAll('[inert][aria-hidden="true"]') ?? [])
        hidden.remove();
      return `${stat.querySelector('dt')?.textContent?.trim()} ${value?.textContent?.trim()}`;
    },
  );
export const hrefs = (root: HTMLElement, tile: number): string[] =>
  Array.from(
    root.querySelectorAll('bx-admin-kpi-tile')[tile]?.querySelectorAll('a.link') ?? [],
  ).map(link => link.getAttribute('href') ?? '');

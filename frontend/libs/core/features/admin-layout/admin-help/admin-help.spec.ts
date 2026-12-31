import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { provideTransloco } from '@jsverse/transloco';

import { HIDDEN_CHAPTERS } from '../admin-modules';

import { AdminHelp } from './admin-help';

import chapters from '#handbook/en';

jest.mock('#handbook/de', () => [
  {
    id: 'README',
    title: 'Contents',
    html: '<a href="/admin/help/dashboard#tasks">Next</a>',
    fallback: 'missing',
  },
  { id: 'dashboard', title: 'Dashboard', html: '<h2>Tasks</h2>', fallback: 'outdated' },
  { id: 'dashboard-details', title: 'Details', html: '', parent: 'dashboard' },
  { id: 'style-guide', title: 'Gestaltung', html: '' },
]);

it('lists handbook titles, filters them, focuses linked headings and reports missing chapters', async () => {
  const hidden = signal(new Set<string>());
  TestBed.configureTestingModule({
    providers: [
      { provide: HIDDEN_CHAPTERS, useValue: hidden },
      provideRouter([
        { path: 'help', component: AdminHelp },
        { path: 'help/:chapter', component: AdminHelp },
      ]),
      provideTransloco({
        config: { availableLangs: ['en', 'de'], reRenderOnLangChange: true, defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).choose('en');
  const harness = await RouterTestingHarness.create('/help');
  const root = harness.routeNativeElement;
  if (!root) throw new Error('Missing Help page');
  expect(root.querySelectorAll('nav a.page')).toHaveLength(chapters.length);
  expect(root.querySelector('article h2')?.textContent).toBe(chapters[0]?.title);
  const areaSearch = root.querySelector('input');
  if (!areaSearch) throw new Error('Missing chapter search');
  areaSearch.value = 'Customer area';
  areaSearch.dispatchEvent(new Event('input'));
  harness.detectChanges();
  expect(root.querySelector('nav a[href="/help/customer-area"]')?.textContent).toBe(
    'Customer area',
  );
  hidden.set(new Set(['customer-area']));
  harness.detectChanges();
  expect(root.querySelectorAll('nav a.page')).toHaveLength(0);
  expect(root.querySelector('article a[href="/admin/help/customer-area"]')).toBeNull();
  expect(root.querySelector('article a[href="/admin/help/customers"]')).not.toBeNull();
  const task = 'Switch the customer area on or off';
  expect(chapters.find(item => item.id === 'customer-area')?.html).not.toContain(task);
  expect(chapters.find(item => item.id === 'customers')?.html).toContain(task);
  expect(
    root.querySelector(
      'article a[href="/admin/help/customers#switch-the-customer-area-on-or-off"]',
    ),
  ).not.toBeNull();
  areaSearch.value = '';
  areaSearch.dispatchEvent(new Event('input'));
  hidden.set(new Set(['content', 'website', 'customers', 'customer-area', 'comments']));
  harness.detectChanges();
  const contents = root.querySelector('article ul')?.textContent;
  expect(contents).toContain('Media');
  expect(contents).not.toContain('Comments');
  expect(contents).not.toContain('Customers');
  expect(root.querySelector('article a[href="/admin/help/content"]')).toBeNull();
  expect(root.querySelector('nav a[href="/help/website-languages"]')).toBeNull();
  expect(root.querySelector('article a[href="/admin/help/media"]')).not.toBeNull();
  expect(root.querySelector('article a[href="/admin/help/help"]')).not.toBeNull();
  await TestBed.inject(AdminLanguage).choose('de');
  harness.detectChanges();
  const search = root.querySelector('input');
  if (!search) throw new Error('Missing chapter search');
  search.value = 'Details';
  search.dispatchEvent(new Event('input'));
  harness.detectChanges();
  expect(root.querySelectorAll('nav a.page')).toHaveLength(2);
  expect(root.querySelector('nav .groups a')?.textContent).toBe('Details');
  expect(root.querySelector('article')?.lang).toBe('en');
  expect(root.querySelector('article > p')?.textContent?.trim()).toBe('Noch nicht übersetzt');
  const next = root.querySelector<HTMLAnchorElement>('article a');
  if (!next) throw new Error('Missing handbook link');
  const scroll = jest.fn();
  const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scroll });
  try {
    next.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    const heading = harness.routeNativeElement?.querySelector('bx-rich-text h2');
    expect(scroll.mock.contexts).toContain(heading);
    expect(heading?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
  } finally {
    if (original) Object.defineProperty(Element.prototype, 'scrollIntoView', original);
    else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  }
  expect(TestBed.inject(Router).url).toBe('/help/dashboard#tasks');
  expect(harness.routeNativeElement?.querySelector('article > p')?.textContent?.trim()).toBe(
    'Die englische Version ist neuer',
  );
  await harness.navigateByUrl('/help/style-guide');
  expect(harness.routeNativeElement?.querySelector('article')?.lang).toBe('de');
  expect(harness.routeNativeElement?.querySelector('article h2')?.textContent).toBe('Gestaltung');
  await TestBed.inject(AdminLanguage).choose('en');
  await harness.navigateByUrl('/help');
  harness.detectChanges();
  expect(harness.routeNativeElement?.querySelector('article > p')).toBeNull();
  const input = harness.routeNativeElement?.querySelector('input');
  if (!input) throw new Error('Missing chapter search');
  input.value = 'no-chapter-title-will-match-this';
  input.dispatchEvent(new Event('input'));
  harness.detectChanges();
  expect(harness.routeNativeElement?.querySelectorAll('nav a.page')).toHaveLength(0);

  await harness.navigateByUrl('/help/dashboard');
  expect(harness.routeNativeElement?.querySelector('article h2')?.textContent).toBe(
    chapters.find(item => item.id === 'dashboard')?.title,
  );
  await harness.navigateByUrl('/help/website-languages');
  expect(harness.routeNativeElement?.querySelector('[role=alert]')?.textContent).toBe(
    'Chapter not found',
  );
  await harness.navigateByUrl('/help/customer-area');
  expect(harness.routeNativeElement?.querySelector('[role=alert]')?.textContent).toBe(
    'Chapter not found',
  );
  await harness.navigateByUrl('/help/unknown-chapter');
  expect(harness.routeNativeElement?.querySelector('[role=alert]')?.textContent).toBe(
    'Chapter not found',
  );
});

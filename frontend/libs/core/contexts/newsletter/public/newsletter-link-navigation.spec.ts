import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, RouterOutlet, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { NewsletterApi } from '@basic/contexts/newsletter/api';
import { type Observable, Subject, of } from 'rxjs';

import { LanguageSwitch } from '../../../components/language-switch/language-switch';
import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { newsletterRoutes } from '../module';

@Component({
  imports: [LanguageSwitch, RouterOutlet],
  template: '<bx-language-switch active="en" /><router-outlet />',
})
class TaskLayout {}

const TOKEN = ['newsletter', 'navigation', 'canary'].join('-');
const api = {
  confirm: jest.fn<Observable<void>, [string]>(() => of(undefined)),
  unsubscribe: jest.fn<Observable<void>, [string]>(() => of(undefined)),
  preferences: jest.fn(() =>
    of({
      address: 'a***@example.org',
      status: 'confirmed',
      locale: 'en',
      locales: ['en', 'de'],
      lists: [],
      unsubscribeToken: 'own-unsubscribe-token',
    }),
  ),
  savePreferences: jest.fn(() => of(undefined)),
};

async function open(path: string): Promise<RouterTestingHarness> {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      { provide: NewsletterApi, useValue: api },
      provideRouter([{ path: ':lang', component: TaskLayout, children: newsletterRoutes }]),
    ],
  });
  await useLanguage();
  const harness = await RouterTestingHarness.create(path);
  await quiet(harness);
  return harness;
}

async function quiet(harness: RouterTestingHarness): Promise<void> {
  await settle(harness.fixture);
  await harness.fixture.whenStable();
  await settle(harness.fixture);
}

beforeEach(() => jest.clearAllMocks());

it.each(['confirm', 'unsubscribe'] as const)(
  'a late %s answer after a language switch does not consume the surviving link',
  async kind => {
    const pending = new Subject<void>();
    api[kind].mockReturnValueOnce(pending);
    const harness = await open(`/en/newsletter/${kind}/${TOKEN}`);
    const root = harness.fixture.nativeElement as HTMLElement;
    find(root, 'bx-newsletter-token-page button').click();
    await quiet(harness);
    find(root, 'a[hreflang="de"]').click();
    await quiet(harness);
    pending.next();
    pending.complete();
    await quiet(harness);

    find(root, 'a[hreflang="en"]').click();
    await quiet(harness);
    find(root, 'bx-newsletter-token-page button').click();
    await quiet(harness);
    expect(api[kind]).toHaveBeenCalledTimes(2);
    expect(api[kind]).toHaveBeenLastCalledWith(TOKEN);
    expect(root.querySelector('bx-newsletter-token-page button')).toBeNull();
  },
);

it.each(['confirm', 'unsubscribe'] as const)(
  'a late %s answer leaves the newer task token available for a language switch',
  async kind => {
    const pending = new Subject<void>();
    api[kind].mockReturnValueOnce(pending);
    const harness = await open(`/en/newsletter/${kind}/${TOKEN}`);
    const root = harness.fixture.nativeElement as HTMLElement;
    find(root, 'bx-newsletter-token-page button').click();
    await quiet(harness);
    expect(api[kind]).toHaveBeenLastCalledWith(TOKEN);

    const newer = 'newer-preferences-token';
    await harness.navigateByUrl(`/en/newsletter/preferences/${newer}`);
    await quiet(harness);
    pending.next();
    pending.complete();
    await quiet(harness);
    find(root, 'a[hreflang="de"]').click();
    await quiet(harness);
    expect(api.preferences).toHaveBeenLastCalledWith(newer);
    expect(api.preferences).toHaveBeenCalledTimes(2);
    expect(root.querySelector('form')).not.toBeNull();
  },
);

it.each(['confirm', 'unsubscribe', 'preferences'] as const)(
  '%s switches with the token in memory and reloads the clean address as a dead link',
  async page => {
    const harness = await open(`/en/newsletter/${page}/${TOKEN}`);
    const root = harness.fixture.nativeElement as HTMLElement;
    const target = `/de/newsletter/${page}`;
    expect(api.confirm).not.toHaveBeenCalled();
    expect(api.unsubscribe).not.toHaveBeenCalled();
    if (page === 'preferences') expect(api.preferences).toHaveBeenLastCalledWith(TOKEN);
    for (const link of root.querySelectorAll<HTMLAnchorElement>('bx-language-switch a'))
      expect(link.getAttribute('href')).not.toContain(TOKEN);
    expect(find(root, 'a[hreflang="de"]').getAttribute('href')).toBe(target);

    await useLanguage('de');
    find(root, 'a[hreflang="de"]').click();
    await quiet(harness);
    expect(TestBed.inject(Router).url).toBe(target);
    if (page === 'preferences') {
      expect(api.preferences).toHaveBeenLastCalledWith(TOKEN);
      find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await quiet(harness);
      expect(api.savePreferences).toHaveBeenCalledWith(TOKEN, 'en', [], '');
    } else {
      find(root, 'bx-newsletter-token-page button').click();
      await quiet(harness);
      expect(api[page]).toHaveBeenCalledWith(TOKEN);
    }

    TestBed.resetTestingModule();
    jest.clearAllMocks();
    const reloaded = await open(target);
    const dead = reloaded.fixture.nativeElement as HTMLElement;
    expect(dead.textContent).toContain(
      page === 'confirm'
        ? 'no longer valid'
        : page === 'unsubscribe'
          ? 'Use the unsubscribe link in a newsletter mail.'
          : 'does not open any settings',
    );
    expect(dead.querySelector('bx-newsletter-token-page button, form')).toBeNull();
    expect(api.confirm).not.toHaveBeenCalled();
    expect(api.unsubscribe).not.toHaveBeenCalled();
    expect(api.preferences).not.toHaveBeenCalled();
  },
);

it('keeps a successful unsubscribe through a language switch, only for this visit', async () => {
  const harness = await open(`/en/newsletter/unsubscribe/${TOKEN}`);
  const root = harness.fixture.nativeElement as HTMLElement;
  find(root, 'bx-newsletter-token-page button').click();
  await quiet(harness);
  expect(root.textContent).toContain('You are unsubscribed');

  await useLanguage('de');
  find(root, 'a[hreflang="de"]').click();
  await quiet(harness);
  expect(TestBed.inject(Router).url).toBe('/de/newsletter/unsubscribe');
  expect(root.textContent).toContain('Sie sind abgemeldet');
  expect(root.querySelector('bx-newsletter-token-page button')).toBeNull();
  expect(api.unsubscribe).toHaveBeenCalledTimes(1);

  await harness.navigateByUrl('/de/newsletter/unsubscribe/another-token');
  await quiet(harness);
  expect(root.querySelector('bx-newsletter-token-page button')).not.toBeNull();
  expect(api.unsubscribe).toHaveBeenCalledTimes(1);

  await harness.navigateByUrl('/en/newsletter/confirm');
  await harness.navigateByUrl('/en/newsletter/unsubscribe');
  await useLanguage('en');
  await quiet(harness);
  expect(root.textContent).toContain('Use the unsubscribe link in a newsletter mail.');
  expect(api.unsubscribe).toHaveBeenCalledTimes(1);
});

it('does not send an unsubscribe without a token before any action', async () => {
  const harness = await open('/en/newsletter/unsubscribe');
  const root = harness.fixture.nativeElement as HTMLElement;
  expect(root.textContent).toContain('Use the unsubscribe link in a newsletter mail.');
  expect(root.querySelector('bx-newsletter-token-page button')).toBeNull();
  expect(api.unsubscribe).not.toHaveBeenCalled();
});

it('forgets a token on departure and never gives it to another newsletter task', async () => {
  const harness = await open(`/en/newsletter/confirm/${TOKEN}`);
  await harness.navigateByUrl('/de/newsletter/unsubscribe');
  await harness.navigateByUrl('/en/newsletter/confirm');
  await quiet(harness);
  const root = harness.fixture.nativeElement as HTMLElement;
  expect(root.textContent).toContain('no longer valid');
  expect(api.confirm).not.toHaveBeenCalled();
  expect(api.unsubscribe).not.toHaveBeenCalled();
});

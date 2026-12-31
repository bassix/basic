import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { ApiError } from '@basic/api';
import { NewsletterApi, type NewsletterPreferences } from '@basic/contexts/newsletter/api';
import { type Observable, of, throwError } from 'rxjs';

import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { NewsletterPreferencesPage } from './newsletter-preferences-page';

const view: NewsletterPreferences = {
  address: 'a***@example.org',
  name: 'Zoë 李',
  status: 'confirmed',
  locale: 'en',
  locales: ['en', 'de'],
  unsubscribeToken: 'u-1',
  lists: [
    { id: 'l1', key: 'news', names: { en: 'News', de: 'Neuigkeiten' }, subscribed: true },
    { id: 'l2', key: 'tips', names: { en: 'Tips' }, subscribed: false },
  ],
};

class ApiStub {
  public readonly saved: unknown[] = [];
  public saveError: ApiError | null = null;

  constructor(private readonly answer: NewsletterPreferences | ApiError) {}

  public preferences(token: string): Observable<NewsletterPreferences> {
    expect(token).toBe('tok-1');

    return this.answer instanceof ApiError ? throwError(() => this.answer) : of(this.answer);
  }

  public savePreferences(
    token: string,
    locale: string,
    lists: readonly string[],
    name?: string | null,
  ): Observable<void> {
    this.saved.push([token, locale, lists, name]);

    return this.saveError ? throwError(() => this.saveError) : of(undefined);
  }
}

async function render(answer: NewsletterPreferences | ApiError) {
  const api = new ApiStub(answer);

  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: NewsletterApi, useValue: api },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ token: 'tok-1' }) } },
      },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(NewsletterPreferencesPage);

  await settle(fixture);
  await settle(fixture);

  return { api, fixture, root: fixture.nativeElement as HTMLElement };
}

describe('NewsletterPreferencesPage', () => {
  it('shows the masked address, the offered lists and saves the changed choice with the token', async () => {
    const { api, fixture, root } = await render(view);

    expect(root.textContent).toContain('a***@example.org');
    const name = find<HTMLInputElement>(root, 'input[name="name"]');
    expect(name.value).toBe('Zoë 李');
    expect(name.required).toBe(false);
    expect(name.getAttribute('maxlength')).toBeNull();
    name.value = 'Ada';
    name.dispatchEvent(new Event('input'));
    expect(root.querySelectorAll('bx-checkbox')).toHaveLength(2);
    find<HTMLButtonElement>(
      root.querySelectorAll('bx-checkbox')[1] as HTMLElement,
      'input',
    ).click();
    const language = find<HTMLSelectElement>(root, 'select');
    language.value = 'de';
    language.dispatchEvent(new Event('change'));
    await settle(fixture);
    find<HTMLButtonElement>(root, 'form button').click();
    await settle(fixture);

    expect(api.saved).toEqual([['tok-1', 'de', ['l1', 'l2'], 'Ada']]);
    expect(root.textContent).toContain('Your settings are saved.');
  });

  it('saves an empty name without a required error and announces server validation at the field', async () => {
    const { api, fixture, root } = await render({ ...view, name: null });
    const name = find<HTMLInputElement>(root, 'input[name="name"]');
    expect(name.value).toBe('');
    find<HTMLButtonElement>(root, 'form button').click();
    await settle(fixture);
    expect(api.saved).toEqual([['tok-1', 'en', ['l1'], '']]);
    expect(root.textContent).toContain('Your settings are saved.');

    name.value = 'Ada';
    name.dispatchEvent(new Event('input'));
    api.saveError = new ApiError(422, { violations: [{ field: 'name', code: 'invalid' }] });
    find<HTMLButtonElement>(root, 'form button').click();
    await settle(fixture);
    expect(name.getAttribute('aria-invalid')).toBe('true');
    const errorId = name.getAttribute('aria-describedby');
    expect(errorId).not.toBeNull();
    expect(root.querySelector(`[id="${errorId}"]`)?.textContent).toContain(
      'at most 120 characters',
    );
    expect(root.querySelector('[aria-live="polite"]')?.textContent).toContain(
      'at most 120 characters',
    );

    name.value = '';
    name.dispatchEvent(new Event('input'));
    api.saveError = null;
    await settle(fixture);
    expect(name.getAttribute('aria-invalid')).not.toBe('true');
    find<HTMLButtonElement>(root, 'form button').click();
    await settle(fixture);
    expect(api.saved.at(-1)).toEqual(['tok-1', 'en', ['l1'], '']);
    expect(root.textContent).toContain('Your settings are saved.');
  });

  it('preserves the failure notice and entered name when saving fails', async () => {
    const { api, fixture, root } = await render(view);
    api.saveError = new ApiError(503);
    find<HTMLButtonElement>(root, 'form button').click();
    await settle(fixture);
    expect(root.querySelector('bx-alert[tone="error"]')).not.toBeNull();
    expect(find<HTMLInputElement>(root, 'input[name="name"]').value).toBe('Zoë 李');
  });

  it('says only that the link opens nothing for an unknown token', async () => {
    const { root } = await render(new ApiError(404));

    expect(root.querySelector('form')).toBeNull();
    expect(root.textContent).toContain('does not open any settings');
  });

  it('offers the one-click unsubscribe of the person and shows a neutral notice for an expired link', async () => {
    const ready = await render(view);

    expect(
      find<HTMLAnchorElement>(ready.root, 'a[href$="/newsletter/unsubscribe/u-1"]').textContent,
    ).toContain('Unsubscribe');

    TestBed.resetTestingModule();
    const expired = await render(new ApiError(410));

    expect(expired.root.querySelector('form')).toBeNull();
    expect(expired.root.querySelector('a[href*="/newsletter/unsubscribe/"]')).toBeNull();
    expect(expired.root.textContent).toContain('This link has expired');
  });
});

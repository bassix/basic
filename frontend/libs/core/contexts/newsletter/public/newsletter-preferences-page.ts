import { afterNextRender, ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toApiError } from '@basic/api';
import {
  Alert,
  Button,
  Checkbox,
  FormFieldWrapper,
  Input,
  injectLocale,
  PageHead,
} from '@basic/components';
import { LinkMemory } from '@basic/contexts/accounts/forms';
import { NewsletterApi, type NewsletterPreferences } from '@basic/contexts/newsletter/api';
import { isLocale, LANGUAGE_NAMES } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

type Outcome = 'loading' | 'ready' | 'saving' | 'saved' | 'invalid' | 'expired' | 'failed';

/**
 * The preference centre behind the link of a newsletter mail (R-30-16, AK-30-06):
 * `/:lang/newsletter/preferences/:token`.
 * The person changes their language and the lists on offer (public lists and the ones they are on) and saves; the
 * address is shown masked. Preference data is read in the browser only; the server never calls the API with the token.
 * An unknown token reads as one notice, an expired one (410) as another that asks for the newest mail.
 * The server answers the page `no-store`, `noindex` and `no-referrer`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, Checkbox, FormFieldWrapper, Input, PageHead, RouterLink, TranslocoPipe],
  selector: 'bx-newsletter-preferences-page',
  styleUrl: './newsletter-preferences-page.scss',
  templateUrl: './newsletter-preferences-page.html',
})
export class NewsletterPreferencesPage {
  protected readonly locale = injectLocale();
  protected readonly outcome = signal<Outcome>('loading');
  protected readonly view = signal<NewsletterPreferences | null>(null);
  protected readonly chosen = signal<readonly string[]>([]);
  protected readonly language = signal('');
  protected readonly name = signal('');
  protected readonly nameInvalid = signal(false);

  private readonly api = inject(NewsletterApi);
  private readonly token = inject(LinkMemory).read(
    'newsletter/preferences',
    inject(ActivatedRoute).snapshot.paramMap.get('token') ?? '',
    ['newsletter/preferences'],
  );

  constructor() {
    if (this.token === '') this.outcome.set('invalid');
    else afterNextRender(() => void this.load());
  }

  protected languages(): readonly { readonly code: string; readonly name: string }[] {
    return (this.view()?.locales ?? [])
      .filter(isLocale)
      .map(code => ({ code, name: LANGUAGE_NAMES[code] }));
  }

  protected nameOf(list: NewsletterPreferences['lists'][number]): string {
    return list.names[this.locale()] ?? list.names['en'] ?? list.key;
  }

  protected toggle(id: string, on: boolean): void {
    this.chosen.update(ids => (on ? [...ids, id] : ids.filter(item => item !== id)));
    this.outcome.set('ready');
  }

  protected pick(event: Event): void {
    this.language.set((event.target as HTMLSelectElement).value);
    this.outcome.set('ready');
  }

  protected editName(value: string): void {
    this.name.set(value);
    this.nameInvalid.set(false);
    this.outcome.set('ready');
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.outcome() === 'saving') return;
    this.nameInvalid.set(false);
    this.outcome.set('saving');
    try {
      await firstValueFrom(
        this.api.savePreferences(this.token, this.language(), this.chosen(), this.name()),
      );
      this.outcome.set('saved');
    } catch (error: unknown) {
      const invalid = toApiError(error).violations.some(item => item.field === 'name');
      this.nameInvalid.set(invalid);
      this.outcome.set(invalid ? 'ready' : 'failed');
    }
  }

  private async load(): Promise<void> {
    try {
      const view = await firstValueFrom(this.api.preferences(this.token));
      this.view.set(view);
      this.chosen.set(view.lists.filter(list => list.subscribed).map(list => list.id));
      this.language.set(view.locale);
      this.name.set(view.name ?? '');
      this.outcome.set('ready');
    } catch (error: unknown) {
      const status = toApiError(error).status;
      this.outcome.set(status === 404 ? 'invalid' : status === 410 ? 'expired' : 'failed');
    }
  }
}

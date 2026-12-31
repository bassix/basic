import {
  ChangeDetectionStrategy,
  Component,
  afterNextRender,
  computed,
  input,
  signal,
} from '@angular/core';
import { type OperatorDeveloper, decodeParts } from '@basic/api';
import { canonicalPhone, contactHref, contactText, injectLocale } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

/** The final imprint section; plain contact values exist only after hydration. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  selector: 'bx-developer-imprint',
  styleUrl: './developer-imprint.scss',
  templateUrl: './developer-imprint.html',
})
export class DeveloperImprint {
  public readonly developer = input.required<OperatorDeveloper>();
  private readonly locale = injectLocale();
  private readonly hydrated = signal(false);
  protected readonly country = computed(() => {
    const code = this.developer().countryCode;
    return code && /^[A-Z]{2}$/.test(code)
      ? new Intl.DisplayNames([this.locale()], { type: 'region' }).of(code)
      : '';
  });
  protected readonly city = computed(() =>
    [this.developer().postalCode, this.developer().city].filter(Boolean).join(' '),
  );
  protected readonly website = computed(() =>
    this.developer()
      .url?.replace(/^https:\/\//, '')
      .replace(/\/$/, ''),
  );
  protected readonly contacts = computed(() => {
    if (!this.hydrated()) return [];
    const developer = this.developer();
    return (['phone', 'email'] as const).flatMap(kind => {
      const masked = developer[kind];
      try {
        const value = masked?.kind === kind ? contactText(decodeParts(masked.parts)) : '';
        const href = contactHref(
          kind,
          kind === 'phone' ? (canonicalPhone(value, developer.countryCode ?? '') ?? value) : value,
        );
        return value && href ? [{ kind, value, href }] : [];
      } catch {
        return [];
      }
    });
  });

  constructor() {
    afterNextRender(() => this.hydrated.set(true));
  }
}

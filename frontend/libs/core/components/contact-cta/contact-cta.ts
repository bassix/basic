import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { PublicModuleState } from '@basic/api';
import { localizeSegments, pageSegments } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { blockHref } from '../blocks/block';
import { UniqueId } from '../form-field/unique-id';
import { injectLocale } from '../format/locale';
import { Icon } from '../icon/icon';
import {
  closingAvailable,
  injectPageFrame,
  type PublicFrameType,
  showsClosing,
} from '../page-frame-options/page-frame-options';
import { Picture } from '../picture/picture';

/**
 * The call to action at the end of a content page: one statement, one action to the contact form. The text comes
 * from the translations (`page.cta`); a build-out overrides them in its project texts. With the project option
 * `pageFrame.closing` it becomes the closing band of the site: full width, its own wording and action, on the dark
 * band or the primary container, with an optional darkened picture (by address), a second line of text and an
 * icon on the action. Without the option nothing changes.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-closing]': "closing() ? (closing()?.tone ?? 'default') : null",
    '[attr.hidden]': 'enabled() ? null : true',
  },
  imports: [Icon, NgComponentOutlet, Picture, TranslocoPipe],
  selector: 'bx-contact-cta',
  styleUrls: ['./contact-cta.scss', './contact-cta-closing.scss'],
  templateUrl: './contact-cta.html',
})
export class ContactCta {
  public readonly pageType = input<PublicFrameType>('page');
  /** Existing page/post callers keep their contact box when no closing band is configured. */
  public readonly fallback = input(true);
  private readonly contactActive = toSignal(inject(PublicModuleState).publicActive('contact'), {
    initialValue: false,
  });
  protected readonly available = computed(() =>
    closingAvailable(this.closing(), this.contactActive()),
  );
  protected readonly titleId = inject(UniqueId).next('bx-contact-cta-title');
  private readonly locale = injectLocale();
  protected readonly closing = signal(injectPageFrame().closing).asReadonly();
  protected readonly enabled = computed(
    () =>
      this.available() &&
      (this.closing() ? showsClosing(this.closing(), this.pageType()) : this.fallback()),
  );
  protected readonly accent = computed(
    () =>
      !!this.closing()?.secondLineKey && (this.closing()?.secondLineStyle ?? 'plain') !== 'plain',
  );
  protected readonly contact = computed(
    () =>
      ['', this.locale(), ...pageSegments('contact', this.locale())].join('/') + '#contact-form',
  );
  /** The action of the closing band; the default is the contact form. */
  protected readonly action = computed(() => {
    const action = this.closing()?.action;

    if (action === undefined) {
      return { labelKey: 'page.cta.action', href: this.contact(), icon: null };
    }

    const path = localizeSegments(action.path === '' ? [] : action.path.split('/'), this.locale());
    const query = new URLSearchParams(action.query ?? {}).toString();

    return {
      labelKey: action.labelKey,
      icon: action.icon ?? null,
      href: ['', this.locale(), ...path].join('/') + (query === '' ? '' : `?${query}`),
    };
  });
  protected readonly imageKey = computed(() => {
    const key = this.closing()?.imageKey?.trim() ?? '';

    return key.length === 0 ? null : key;
  });
  /** The picture only through the link rule of blocks (`/path` or `https://`), never a script address. */
  protected readonly image = computed(() => blockHref(this.closing()?.imageUrl));
  /** The candidates `url width` of the picture; one with an address the link rule refuses drops the whole list. */
  protected readonly srcset = computed(() => {
    const candidates = (this.closing()?.imageSrcset ?? '')
      .split(',')
      .map(item => item.trim().split(/\s+/))
      .filter(parts => parts[0] !== '');

    if (this.image() === null || candidates.length === 0) {
      return null;
    }

    const safe = candidates.every(
      ([url, width, ...rest]) =>
        blockHref(url) !== null && /^\d+w$/.test(width ?? '') && rest.length === 0,
    );

    return safe ? candidates.map(parts => parts.join(' ')).join(', ') : null;
  });
}

import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { LEGAL_KINDS, LegalAdminApi } from '@basic/api';
import { Badge, Button, Card, ErrorState, FormatDate, Skeleton } from '@basic/components';
import { LANGUAGE_NAMES, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { LEGAL_STATE_TONES, legalProblem, legalState } from './legal-data';

/**
 * The legal documents (SR-07, `legal.read`): one card per kind (legal notice, privacy policy, terms) with a line per
 * language that says what the website shows (a published revision, the starter text) and whether a draft waits, with
 * its last change; each line opens the editor of that document.
 */
/** In the order of the site; a language it does not offer comes last. */
function place(locale: Locale): number {
  const index = SUPPORTED_LOCALES.indexOf(locale);

  return index === -1 ? SUPPORTED_LOCALES.length : index;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Badge, Button, Card, ErrorState, FormatDate, RouterLink, Skeleton, TranslocoPipe],
  selector: 'bx-admin-legal',
  styleUrl: './legal.scss',
  templateUrl: './legal.html',
})
export class AdminLegal {
  private readonly api = inject(LegalAdminApi);
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);

  protected readonly tones = LEGAL_STATE_TONES;
  protected readonly documents = rxResource({ stream: () => this.api.documents() });
  protected readonly kinds = computed(() => {
    const documents = this.documents.hasValue() ? this.documents.value() : [];

    return LEGAL_KINDS.map(kind => ({
      kind,
      documents: documents
        .filter(document => document.kind === kind)
        .sort((a, b) => place(a.locale) - place(b.locale))
        .map(document => ({
          ...document,
          language: LANGUAGE_NAMES[document.locale],
          state: legalState(document),
        })),
    }));
  });
  protected readonly problem = computed(() => {
    this.lang();

    return legalProblem(this.documents.error(), key => this.transloco.translate<string>(key));
  });
}

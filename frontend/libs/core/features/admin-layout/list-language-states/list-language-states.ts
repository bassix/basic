import {
  ChangeDetectionStrategy,
  Component,
  ViewEncapsulation,
  computed,
  inject,
  input,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type EditorLanguage, type PageListState } from '@basic/api';
import { Badge, type BadgeTone } from '@basic/components';
import { LANGUAGE_NAMES, type Locale } from '@basic/i18n';
import { TranslocoService, TranslocoPipe } from '@jsverse/transloco';

type LanguageState = Exclude<PageListState, 'expired'>;
const LANGUAGE_STATES: readonly LanguageState[] = [
  'published',
  'changes',
  'scheduled',
  'draft',
  'absent',
  'not_planned',
];
export const PAGE_STATES: readonly PageListState[] = [...LANGUAGE_STATES, 'expired'];
export const PAGE_STATE_TONES: Record<LanguageState, BadgeTone> = {
  published: 'success',
  changes: 'warning',
  scheduled: 'info',
  draft: 'warning',
  absent: 'neutral',
  not_planned: 'neutral',
};
export function stateKey(state: PageListState): string {
  if (state === 'expired') return 'admin.dashboard.kpi.content.expired';
  return state === 'changes'
    ? 'admin.languageStrip.unpublishedChanges'
    : `admin.languageStrip.state.${state}`;
}
export function languageGroups(
  languages: readonly EditorLanguage[],
): readonly { readonly state: LanguageState; readonly locales: readonly Locale[] }[] {
  return LANGUAGE_STATES.filter(state => state !== 'absent' && state !== 'not_planned').flatMap(
    state => {
      const locales = languages
        .filter(row =>
          state === 'changes'
            ? row.state === 'published' && row.unpublishedChanges
            : row.state === state,
        )
        .map(row => row.locale);
      return locales.length ? [{ state, locales }] : [];
    },
  );
}
@Component({
  selector: 'bx-list-language-states',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Badge, TranslocoPipe],
  templateUrl: './list-language-states.html',
  styleUrl: './list-language-states.scss',
})
export class ListLanguageStates {
  public readonly languages = input.required<readonly EditorLanguage[]>();
  private readonly text = inject(TranslocoService);
  private readonly lang = toSignal(this.text.langChanges$);
  protected readonly groups = computed(() => languageGroups(this.languages()));
  /** Planned, and its time passed without a publication (issue 3055). */
  protected readonly overdue = computed(() => {
    const locales = this.languages()
      .filter(row => row.overdue === true)
      .map(row => row.locale);
    return locales.length > 0 ? locales : null;
  });
  protected readonly tones = PAGE_STATE_TONES;
  protected name(locale: Locale): string {
    return this.languageNames([locale]);
  }
  protected readonly key = stateKey;
  protected languageNames(locales: readonly Locale[]): string {
    this.lang();
    const names = new Intl.DisplayNames([this.text.getActiveLang()], { type: 'language' });
    return locales.map(locale => names.of(locale) ?? LANGUAGE_NAMES[locale]).join(', ');
  }
}

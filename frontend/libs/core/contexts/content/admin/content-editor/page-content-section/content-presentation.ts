import { type EditorContentSummary } from '@basic/api';
import { type BadgeTone, type BlockRegistry, blockTypeLabel } from '@basic/components';
import { type Locale } from '@basic/i18n';
import { type TranslocoService } from '@jsverse/transloco';

const TONES: Readonly<Record<string, BadgeTone>> = {
  published: 'success',
  scheduled: 'info',
  draft: 'warning',
  absent: 'neutral',
  not_planned: 'neutral',
};

export function contentState(
  row: Pick<EditorContentSummary, 'languages'>,
  locale: Locale,
): {
  readonly state: string;
  readonly tone: BadgeTone;
} {
  const state = row.languages.find(language => language.locale === locale)?.state ?? 'absent';
  return { state, tone: TONES[state] ?? 'neutral' };
}

export function blockSummary(
  types: readonly string[],
  text: TranslocoService,
  registry: BlockRegistry,
): string {
  if (types.length === 0) return text.translate('admin.content.blocks.none');
  const labels = types.map(type => blockTypeLabel(type, registry, text));
  return text.translate(`admin.content.blocks.${types.length === 1 ? 'one' : 'other'}`, {
    count: types.length,
    types: labels.join(', '),
  });
}

/** A compact list is plain text; all pages remain visible in the expanded sharing notice. */
export function pageSummary(
  titles: readonly string[],
  total: number,
  text: TranslocoService,
): string {
  const shown = titles.slice(0, 3);
  const first = shown.join(', ');
  const more = Math.max(0, total - shown.length);
  return more > 0
    ? `${first} ${text.translate(`admin.content.list.more.${more === 1 ? 'one' : 'other'}`, { count: more })}`
    : first;
}

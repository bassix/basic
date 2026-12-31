import { type Signal, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslocoService } from '@jsverse/transloco';
import { combineLatest, map } from 'rxjs';

import { STYLEGUIDE_SCOPE } from './styleguide-texts';

/**
 * Texts of the style guide scope that a component needs as values in TypeScript (column labels, the texts of a
 * problem), by the last part of their key: `injectScopedTexts('display.table.columns', ['city'])` gives
 * `{ city: 'City' }` in the active language and follows the language switch. Call in an injection context.
 */
export function injectScopedTexts<const Name extends string>(
  prefix: string,
  names: readonly Name[],
): Signal<Readonly<Record<Name, string>>> {
  const transloco = inject(TranslocoService);
  const texts = combineLatest(
    names.map(name => transloco.selectTranslate<string>(`${prefix}.${name}`, {}, STYLEGUIDE_SCOPE)),
  ).pipe(
    map(
      values =>
        Object.fromEntries(names.map((name, index) => [name, values[index] ?? ''])) as Record<
          Name,
          string
        >,
    ),
  );

  return toSignal(texts, {
    initialValue: Object.fromEntries(names.map(name => [name, ''])) as Record<Name, string>,
  });
}

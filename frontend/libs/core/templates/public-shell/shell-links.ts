import { type Signal, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { type NavigationItem } from '@basic/components';
import { type Locale, localizeSegments } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';
import { filter, map, merge } from 'rxjs';

/** A page the shell links to: the key of its label in the `core` texts and its path below the language prefix. */
export interface ShellLink {
  readonly labelKey: string;
  /** Path without the language prefix; empty for the home page; a legal page by its English slug (`privacy`). */
  readonly path: string;
}

/**
 * Turns shell links into navigation items for the active language: translated label, address with the language prefix
 * (a legal page with its slug in that language) and `current` for the page the visitor is on or a page below it (the
 * contact entry on the thanks page; the home page only on itself). Call it in an injection context.
 */
export function shellLinks(
  links: () => readonly ShellLink[],
  locale: () => Locale,
): Signal<NavigationItem[]> {
  const transloco = inject(TranslocoService);
  const router = inject(Router);
  // the labels follow the language and appear when a catalogue arrives after the first render
  const texts = toSignal(
    merge(
      transloco.langChanges$,
      transloco.events$.pipe(filter(event => event.type === 'translationLoadSuccess')),
    ),
    { initialValue: null },
  );
  const url = toSignal(
    router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => router.url),
    ),
    { initialValue: router.url },
  );

  return computed(() => {
    const here = url().split(/[?#]/)[0] ?? '';

    texts();

    return links().map(link => {
      const path = localizeSegments(link.path === '' ? [] : link.path.split('/'), locale());
      const href = ['', locale(), ...path].join('/');

      const current = href === here || (link.path !== '' && here.startsWith(`${href}/`));

      return { label: transloco.translate(link.labelKey), href, current };
    });
  });
}

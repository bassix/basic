import type { PaletteHit } from '@basic/api';
import type { IconName } from '@basic/components';
import { websiteFields } from '@basic/contexts/website/palette';
import type { AdminNavHome } from '@basic/templates';
import { catchError, map, merge, type Observable, of, startWith, switchMap, timer } from 'rxjs';

import {
  type AdminModuleDescriptor,
  type PaletteSearch,
  STARTER_ADMIN_MODULES,
} from '../admin-modules';

export interface Option extends PaletteHit {
  readonly icon?: IconName;
  readonly source?: string;
}
export interface Group {
  title: string;
  items: Option[];
  message?: string;
}
export interface Reply {
  provider: string;
  hits?: readonly PaletteHit[];
  failed?: boolean;
}

export function providers(
  navigation: readonly AdminNavHome[],
  descriptors: readonly AdminModuleDescriptor[],
): PaletteSearch[] {
  return navigation.flatMap(home => {
    const links = home.link ? [home.link] : home.links;
    return (
      descriptors
        .find(d => d.id === home.id)
        ?.search?.filter(s => links.some(link => link.href === s.list)) ?? []
    );
  });
}

export function answers(
  sources: readonly PaletteSearch[],
  q: string,
  read: (provider: string, q: string) => Observable<readonly PaletteHit[]>,
): Observable<Reply> {
  return timer(150).pipe(
    switchMap(() =>
      merge(
        ...sources.map(({ provider }) =>
          read(provider, q).pipe(
            map(hits => ({ provider, hits })),
            catchError(() => of({ provider, failed: true })),
          ),
        ),
      ),
    ),
    startWith(...sources.map(({ provider }) => ({ provider }))),
  );
}

export function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Map folded indices back to graphemes, including combining marks. */
export function parts(text: string, q: string): { text: string; match: boolean }[] {
  const needle = fold(q);
  if (!needle || !fold(text).includes(needle)) return [{ text, match: false }];
  const chunks = Array.from(text.matchAll(/\P{M}\p{M}*|\p{M}+/gu), m => m[0]);
  const offsets: number[] = [];
  let value = '';
  for (const chunk of chunks) {
    value += fold(chunk);
    offsets.push(value.length);
  }
  let end = 0;
  const result: { text: string; match: boolean }[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const start = offsets[i - 1] ?? 0;
    if (start >= end && value.startsWith(needle, start)) end = start + needle.length;
    const match = start < end;
    const last = result.at(-1);
    if (last?.match === match) last.text += chunks[i];
    else result.push({ text: chunks[i] ?? '', match });
  }
  return result;
}

export function move(key: string, index: number, size: number): number {
  if (!size || key === 'Home') return 0;
  if (key === 'End') return size - 1;
  return (index + size + (key === 'ArrowDown' ? 1 : -1)) % size;
}

function directoryKind(kind: string): boolean {
  return STARTER_ADMIN_MODULES.some(home =>
    home.search?.some(source => source.privateHit && source.provider === kind),
  );
}

export function remember(items: readonly Option[], item: Option): Option[] {
  // Staff share one directory URL. Their lookup stays in memory with the recent selection.
  const destination = (option: Option): string =>
    directoryKind(option.kind) ? option.meta || option.title : option.route;
  const key = destination(item);
  return [item, ...items.filter(previous => destination(previous) !== key)].slice(0, 5);
}

export function fieldsFor(
  home: AdminModuleDescriptor | undefined,
  modules: readonly AdminModuleDescriptor[],
): NonNullable<AdminModuleDescriptor['fields']> {
  return (home?.paletteFields ? websiteFields(modules) : home?.fields) ?? [];
}

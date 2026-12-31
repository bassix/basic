import {
  computed,
  inject,
  linkedSignal,
  type Resource,
  type ResourceLoaderParams,
  type ResourceSnapshot,
  resourceFromSnapshots,
  type Signal,
} from '@angular/core';
import { type RxResourceOptions, rxResource } from '@angular/core/rxjs-interop';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';

/** The answer a list shows. It stays on screen while the next one loads. `V` is `T` once `hasValue()` said so. */
export interface ListResource<T, V = T | undefined> extends Omit<Resource<V>, 'hasValue'> {
  hasValue(): this is ListResource<T, T>;
  reload(): boolean;
  update(change: (value: T | undefined) => T | undefined): void;
  /**
   * The rows on screen answer another query than the one of the page: they may be read, but nobody may select them or
   * act on them. A reload of the same query is not stale.
   */
  readonly stale: Signal<boolean>;
  /** The answer to the query of the page. Only its rows may be selected, changed or counted into pages. */
  readonly current: Signal<T | undefined>;
  /** For `bx-pagination`. */
  readonly state: Signal<'success' | 'loading' | 'error'>;
}

export interface ListAnswers<T, P> {
  /** How many entries an answer holds: an empty list says nothing about another query and is not kept for it. */
  readonly entries: (answer: T) => number;
  /** What makes two requests the same question, when `params` also carries a revision. */
  readonly query?: (params: NonNullable<P>) => unknown;
}

interface Request<P> {
  readonly params: P;
  readonly access: string;
}

interface Shown<T> {
  readonly snapshot: ResourceSnapshot<T | undefined>;
  readonly query: string | null;
  readonly access: string;
}

/**
 * An `rxResource` for an admin list. Angular drops the value as soon as the request changes, and every list then
 * replaced its rows by a skeleton: the page collapsed and grew again (issue 2614). Here the rows stay until the next
 * answer, so a skeleton is only for the first load (`isLoading() && !hasValue()`).
 *
 * Rows never outlive the account or the permissions they were read with, nor an error. Who asks is a part of every
 * request, so a list need not name it in its `params`: the moment a permission is taken away the rows are gone, and the
 * server is asked again.
 */
export function listResource<T, P>(
  options: RxResourceOptions<T, P> & { readonly params: () => P },
  answers: ListAnswers<T, P>,
): ListResource<T> {
  const session = inject(AdminSession);
  const { params: asked, stream, ...rest } = options;
  const asking = computed(() => asked());
  const access = computed(() =>
    JSON.stringify([session.me?.()?.id, session.generation?.(), session.me?.()?.permissions]),
  );
  const source = rxResource<T, Request<P> | undefined>({
    ...rest,
    params: () => {
      const params = asking();
      return params === undefined ? undefined : { params, access: access() };
    },
    stream: ({ params: request, ...context }) =>
      stream({ ...context, params: request.params } as ResourceLoaderParams<P>),
  });
  const query = computed(() => {
    const params = asking();
    return params === undefined || params === null
      ? null
      : JSON.stringify(answers.query?.(params) ?? params);
  });
  const shown = linkedSignal<Shown<T>, Shown<T>>({
    source: () => ({ snapshot: source.snapshot(), query: query(), access: access() }),
    computation: (now, previous) => {
      const before = previous?.value;
      if (now.snapshot.status !== 'loading' || before === undefined) return now;
      if (before.snapshot.status === 'error' || before.access !== now.access) return now;
      const { value } = before.snapshot;
      const same = before.query === now.query;
      if (value === undefined || (!same && answers.entries(value) === 0)) return now;
      return { ...before, snapshot: { status: same ? 'reloading' : 'loading', value } };
    },
  });
  const kept = resourceFromSnapshots(() => shown().snapshot);

  const stale = computed(() => shown().query !== query());
  const current = computed(() => (kept.hasValue() && !stale() ? kept.value() : undefined));

  return {
    value: kept.value,
    status: kept.status,
    error: kept.error,
    isLoading: kept.isLoading,
    snapshot: kept.snapshot,
    hasValue: () => kept.hasValue(),
    stale,
    current,
    state: computed(() =>
      kept.error() ? 'error' : current() === undefined ? 'loading' : 'success',
    ),
    reload: () => source.reload(),
    update: change => {
      source.update(change);
    },
  } as ListResource<T>;
}

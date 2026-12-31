import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { Subject } from 'rxjs';

import { type ListResource, listResource } from './list-resource';

type Answer = readonly string[];
interface Query {
  readonly tab: string;
  readonly revision: number;
}

function render(): {
  list: ListResource<Answer>;
  query: ReturnType<typeof signal<Query>>;
  account: ReturnType<typeof signal<string>>;
  generation: ReturnType<typeof signal<number>>;
  permissions: ReturnType<typeof signal<readonly string[]>>;
  /** The requests so far, the oldest first. */
  sent: () => readonly Subject<Answer>[];
  answer: (rows: Answer) => Promise<void>;
  fail: () => Promise<void>;
  seen: () => readonly [string, Answer | undefined, boolean];
} {
  const query = signal<Query>({ tab: 'open', revision: 1 });
  const account = signal('ada');
  const generation = signal(1);
  const permissions = signal<readonly string[]>(['read']);
  const requests: Subject<Answer>[] = [];
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AdminSession,
        useValue: {
          me: () => ({ id: account(), permissions: permissions() }),
          generation: () => generation(),
        },
      },
    ],
  });
  const list = TestBed.runInInjectionContext(() =>
    listResource(
      {
        params: () => query(),
        stream: () => {
          const request = new Subject<Answer>();
          requests.push(request);
          return request;
        },
      },
      { entries: rows => rows.length, query: ({ tab }) => tab },
    ),
  );
  // Angular hands an answer on after a promise.
  const settled = async (): Promise<void> => {
    await new Promise(resolve => setTimeout(resolve));
    TestBed.tick();
  };
  TestBed.tick();
  return {
    list,
    query,
    account,
    generation,
    permissions,
    sent: () => {
      TestBed.tick();
      return [...requests];
    },
    answer: async rows => {
      TestBed.tick();
      requests.at(-1)?.next(rows);
      await settled();
    },
    fail: async () => {
      TestBed.tick();
      requests.at(-1)?.error(new Error('refused'));
      await settled();
    },
    seen: () => {
      TestBed.tick();
      return [
        list.isLoading() ? (list.hasValue() ? 'rows stay' : 'skeleton') : 'answered',
        list.error() ? undefined : list.value(),
        list.stale(),
      ];
    },
  };
}

describe('listResource', () => {
  it('has a skeleton for the first load only and keeps the rows of a reload in reach', async () => {
    const { list, query, answer, seen } = render();
    expect(seen()).toEqual(['skeleton', undefined, false]);
    expect(list.state()).toBe('loading');
    await answer(['a', 'b']);
    expect(seen()).toEqual(['answered', ['a', 'b'], false]);

    list.reload();
    expect(seen()).toEqual(['rows stay', ['a', 'b'], false]);
    expect(list.current()).toEqual(['a', 'b']);
    expect(list.state()).toBe('success');
    await answer(['b']);
    expect(seen()).toEqual(['answered', ['b'], false]);

    // An action raises the revision: another request, the same question.
    query.set({ tab: 'open', revision: 2 });
    expect(seen()).toEqual(['rows stay', ['b'], false]);
    expect(list.current()).toEqual(['b']);
  });

  it('shows the rows of another query as stale and gives them to nobody', async () => {
    const { list, query, answer, seen } = render();
    await answer(['a']);
    expect(seen()).toEqual(['answered', ['a'], false]);
    query.set({ tab: 'done', revision: 1 });
    expect(seen()).toEqual(['rows stay', ['a'], true]);
    expect(list.current()).toBeUndefined();
    expect(list.state()).toBe('loading');

    query.set({ tab: 'open', revision: 1 });
    expect(seen()).toEqual(['rows stay', ['a'], false]);
    query.set({ tab: 'done', revision: 1 });
    await answer([]);
    expect(seen()).toEqual(['answered', [], false]);
    // "Nothing is done" is no answer to the question what is open.
    query.set({ tab: 'open', revision: 1 });
    expect(seen()).toEqual(['skeleton', undefined, false]);
  });

  it('drops the rows with an error', async () => {
    const { list, answer, fail, seen } = render();
    await answer(['a']);
    list.reload();
    await fail();
    expect(list.state()).toBe('error');
    expect(list.hasValue()).toBe(false);
    list.reload();
    expect(seen()).toEqual(['skeleton', undefined, false]);
    await answer(['a']);
    expect(seen()).toEqual(['answered', ['a'], false]);
  });

  type Rendered = ReturnType<typeof render>;
  it.each<[string, (list: Rendered) => void]>([
    ['a permission is taken away', ({ permissions }) => permissions.set([])],
    ['a permission is added', ({ permissions }) => permissions.set(['read', 'delete'])],
    ['another account signs in', ({ account }) => account.set('bob')],
    ['the same account signs in again', ({ generation }) => generation.set(2)],
  ])('drops the rows at once and asks again when %s, with the same query', async (_, change) => {
    const rendered = render();
    const { list, sent, answer, seen } = rendered;
    await answer(['secret']);
    expect(seen()).toEqual(['answered', ['secret'], false]);

    change(rendered);
    // Before anything else runs: no answer, no change detection and no effect stands between.
    expect(list.hasValue()).toBe(false);
    expect(list.value()).toBeUndefined();
    expect(list.current()).toBeUndefined();
    expect(list.isLoading()).toBe(true);
    expect(sent()).toHaveLength(2);
    expect(seen()).toEqual(['skeleton', undefined, false]);
    await answer(['allowed']);
    expect(seen()).toEqual(['answered', ['allowed'], false]);
  });

  it('drops rows that stay for a reload with the permission, and the answer that was on its way', async () => {
    const { list, permissions, sent, answer, seen } = render();
    await answer(['secret']);
    list.reload();
    expect(seen()).toEqual(['rows stay', ['secret'], false]);

    permissions.set([]);
    expect(list.hasValue()).toBe(false);
    expect(sent()).toHaveLength(3);
    sent()[1]?.next(['secret']);
    await new Promise(resolve => setTimeout(resolve));
    expect(seen()).toEqual(['skeleton', undefined, false]);
  });

  it('keeps the rows and asks nobody when the account is read again and says the same', async () => {
    const { permissions, sent, answer, seen } = render();
    await answer(['a']);
    permissions.set(['read']);
    expect(seen()).toEqual(['answered', ['a'], false]);
    expect(sent()).toHaveLength(1);
  });

  it('takes a change of a row on the page', async () => {
    const { list, answer, seen } = render();
    await answer(['a', 'b']);
    list.update(rows => rows?.filter(row => row !== 'a'));
    expect(seen()).toEqual(['answered', ['b'], false]);
  });
});

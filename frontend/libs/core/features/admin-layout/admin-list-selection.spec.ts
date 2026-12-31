import { signal } from '@angular/core';

import {
  AdminListSelection,
  type AdminSelectionPage,
  type AdminSelectionRow,
} from './admin-list-selection';

function setup(): {
  page: ReturnType<typeof signal<AdminSelectionPage | undefined>>;
  selection: AdminListSelection;
} {
  const page = signal<AdminSelectionPage | undefined>({
    context: 'account:content:query:1',
    rows: ['a', 'b', 'c'].map(id => ({ id, label: `Title ${id}` })),
  });
  return { page, selection: new AdminListSelection(page) };
}

it('deduplicates and intersects controlled IDs with the rendered page', () => {
  const { selection, page } = setup();
  selection.select(['a', 'c', 'a', 'hidden', '']);
  expect(selection.selectedIds()).toEqual(['a', 'c']);
  const consent = selection.prepare(() => true);
  expect(consent?.rows.map(row => row.id)).toEqual(['a', 'c']);
  page.update(value => value && { ...value, rows: value.rows.slice(1) });
  expect(selection.selectedIds()).toEqual(['c']);
});

it('keeps the question open when an answer to the same query arrives between choosing and confirming', async () => {
  const { page } = setup();
  const query = signal('query 1');
  const selection = new AdminListSelection(page, query);
  selection.select(['a', 'c']);
  const consent = selection.prepare(() => true);
  if (!consent) throw new Error('Missing consent');

  page.set({ context: 'query 1', rows: [{ id: 'c', label: 'Another title' }] });
  expect(selection.pending()).toBe(consent);
  const apply = jest.fn().mockResolvedValue('changed');
  const result = await selection.execute(consent, () => true, apply);
  expect(result?.rows.map(row => [row.label, row.outcome])).toEqual([
    ['Title a', 'changed'],
    ['Title c', 'changed'],
  ]);
});

it.each(['query', 'account', 'failed list'])('closes the question with another %s', change => {
  const { page } = setup();
  const query = signal('query 1');
  const account = signal('ada');
  const selection = new AdminListSelection(page, query, account);
  selection.select(['a']);
  selection.prepare(() => true);
  expect(selection.pending()).not.toBeNull();
  if (change === 'query') query.set('query 2');
  else if (change === 'account') account.set('ben');
  else page.set(undefined);
  expect(selection.pending()).toBeNull();
});

it.each(['page', 'size', 'filter', 'search', 'account', 'generation', 'loading', 'error'])(
  'immediately clears selection, feedback and pending consent for a %s change',
  change => {
    const { selection, page } = setup();
    selection.select(['a']);
    selection.prepare(() => true);
    page.update(value =>
      ['loading', 'error'].includes(change) || value === undefined
        ? undefined
        : { ...value, context: change },
    );
    expect(selection.selectedIds()).toEqual([]);
    expect(selection.pending()).toBeNull();
    expect(selection.result()).toBeNull();
    selection.select(['a']);
    expect(selection.selectedIds()).toEqual(['loading', 'error'].includes(change) ? [] : ['a']);
  },
);

it('freezes confirmation IDs and labels and cancels without any calls', async () => {
  const { selection, page } = setup();
  selection.select(['a', 'c']);
  const consent = selection.prepare(row => row.id === 'c');
  if (consent === null) throw new Error('Missing consent');
  expect(consent).toEqual({
    rows: [{ id: 'c', label: 'Title c' }],
    skipped: 1,
    skippedRows: [{ id: 'a', label: 'Title a' }],
  });
  expect(Object.isFrozen(consent.rows[0])).toBe(true);
  expect(Object.isFrozen(consent.rows)).toBe(true);
  expect(Object.isFrozen(consent)).toBe(true);
  const apply = jest.fn();
  selection.cancel();
  expect(await selection.execute(consent, () => true, apply)).toBeUndefined();
  expect(apply).not.toHaveBeenCalled();
  expect(page()?.rows).toHaveLength(3);
});

it('changes exactly two non-adjacent IDs, excludes a sentinel and prevents double submission', async () => {
  const { selection } = setup();
  selection.select(['a', 'c']);
  const consent = selection.prepare(() => true);
  if (consent === null) throw new Error('Missing consent');
  let finish: (value: 'changed') => void = () => undefined;
  const response = new Promise<'changed'>(resolve => {
    finish = resolve;
  });
  const apply = jest
    .fn<Promise<'changed'>, [AdminSelectionRow, () => boolean]>()
    .mockReturnValueOnce(response)
    .mockResolvedValue('changed');
  const running = selection.execute(consent, () => true, apply);
  expect(selection.busy()).toBe(true);
  expect(selection.selectedIds()).toEqual([]);
  expect(await selection.execute(consent, () => true, apply)).toBeUndefined();
  expect(apply.mock.calls.map(([row]) => row.id)).toEqual(['a']);
  finish('changed');
  expect((await running)?.counts.changed).toBe(2);
  expect(apply.mock.calls.map(([row]) => row.id)).toEqual(['a', 'c']);
  expect(selection.busy()).toBe(false);
});

it('rechecks eligibility and reports confirmed, unchanged, failed and ambiguous results separately', async () => {
  const { selection, page } = setup();
  page.update(
    value =>
      value && {
        ...value,
        rows: ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({
          id,
          label: `Title ${id}`,
        })),
      },
  );
  selection.select(['a', 'b', 'c', 'd', 'e', 'f']);
  const consent = selection.prepare(row => row.id !== 'f');
  if (consent === null) throw new Error('Missing consent');
  const apply = jest
    .fn()
    .mockResolvedValueOnce('changed')
    .mockResolvedValueOnce('unchanged')
    .mockResolvedValueOnce('failed')
    .mockRejectedValueOnce(new Error('Response lost'));
  const result = await selection.execute(consent, row => row.id !== 'e', apply);
  expect(result?.counts).toEqual({
    changed: 1,
    unchanged: 1,
    failed: 1,
    unknown: 1,
    skipped: 2,
  });
  expect(result?.rows.filter(row => ['failed', 'unknown'].includes(row.outcome))).toEqual([
    { id: 'c', label: 'Title c', outcome: 'failed' },
    { id: 'd', label: 'Title d', outcome: 'unknown' },
  ]);
  expect(result?.rows.filter(row => row.outcome === 'skipped')).toEqual([
    { id: 'f', label: 'Title f', outcome: 'skipped' },
    { id: 'e', label: 'Title e', outcome: 'skipped' },
  ]);
  expect(apply).toHaveBeenCalledTimes(4);
  expect(selection.result()).toBe(result);
  page.update(value => value && { ...value, context: 'next query generation' });
  expect(selection.result()).toBeNull();
});

it('stops writes and discards protected feedback after an authorization change', async () => {
  const { selection, page } = setup();
  selection.select(['a', 'c']);
  const consent = selection.prepare(() => true);
  if (consent === null) throw new Error('Missing consent');
  let finish: (value: 'changed') => void = () => undefined;
  const apply = jest.fn<Promise<'changed'>, [AdminSelectionRow, () => boolean]>(
    () =>
      new Promise<'changed'>(resolve => {
        finish = resolve;
      }),
  );
  const running = selection.execute(consent, () => true, apply);
  page.update(value => value && { ...value, context: 'another account' });
  expect(apply.mock.calls[0]?.[1]()).toBe(false);
  finish('changed');
  expect(await running).toBeUndefined();
  expect(apply).toHaveBeenCalledTimes(1);
  expect(selection.result()).toBeNull();
  expect(selection.selectedIds()).toEqual([]);
});

it('retains navigation outcomes only within the same authorization boundary', async () => {
  const { page } = setup();
  const authorization = signal({ account: 'one', read: true });
  const selection = new AdminListSelection(page, () => page()?.context, authorization);
  selection.select(['a', 'c']);
  const consent = selection.prepare(() => true);
  if (!consent) throw new Error('Missing consent');
  let finish: (value: 'changed') => void = () => undefined;
  const apply = jest.fn(
    () =>
      new Promise<'changed'>(resolve => {
        finish = resolve;
      }),
  );
  const running = selection.execute(consent, () => true, apply);
  page.update(value => value && { ...value, context: 'another query' });
  finish('changed');
  const result = await running;
  expect(result?.rows).toEqual([
    { id: 'a', label: 'Title a', outcome: 'changed' },
    { id: 'c', label: 'Title c', outcome: 'skipped' },
  ]);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(selection.result()).toBe(result);
  authorization.set({ account: 'one', read: false });
  expect(selection.result()).toBeNull();
});

it('finishes the consent snapshot across loading and a same-context reload, retaining its result', async () => {
  const { page } = setup();
  const selection = new AdminListSelection(page, () => 'account:content:query:1');
  selection.select(['a', 'c']);
  const consent = selection.prepare(() => true);
  if (!consent) throw new Error('Missing consent');
  const snapshot = page();
  let finish: (value: 'changed') => void = () => undefined;
  const apply = jest
    .fn<Promise<'changed'>, [AdminSelectionRow, () => boolean]>()
    .mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      }),
    )
    .mockResolvedValue('changed');
  const running = selection.execute(consent, () => true, apply);
  page.set(undefined);
  expect(apply.mock.calls[0]?.[1]()).toBe(true);
  if (!snapshot) throw new Error('Missing page');
  page.set({ ...snapshot, rows: snapshot.rows.slice(1) });
  finish('changed');
  const result = await running;
  expect(apply.mock.calls.map(([row]) => row.id)).toEqual(['a', 'c']);
  expect(result?.counts.changed).toBe(2);
  page.set({ ...snapshot });
  expect(selection.result()).toBe(result);
});

it('retains every skipped identity even when no row is eligible', async () => {
  const { selection } = setup();
  selection.select(['a', 'c']);
  const consent = selection.prepare(() => false);
  if (!consent) throw new Error('Missing consent');
  expect(Object.isFrozen(consent.skippedRows)).toBe(true);
  expect(Object.isFrozen(consent.skippedRows[0])).toBe(true);
  const apply = jest.fn();
  const result = await selection.execute(consent, () => false, apply);
  expect(result?.counts.skipped).toBe(2);
  expect(result?.rows).toEqual([
    { id: 'a', label: 'Title a', outcome: 'skipped' },
    { id: 'c', label: 'Title c', outcome: 'skipped' },
  ]);
  expect(apply).not.toHaveBeenCalled();
});

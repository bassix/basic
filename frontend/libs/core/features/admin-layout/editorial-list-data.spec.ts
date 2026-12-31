import { editorialListView, pageListView, pageQuery } from './editorial-list-data';

describe('page publication ordering query state', () => {
  const view = (params: Record<string, string>) => pageListView(key => params[key] ?? null, true);

  it('keeps only valid post term IDs and drops cleared parameters', () => {
    const category = '11111111-2222-5333-8444-555555555555';
    const tag = 'aaaaaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee';
    const query = (type: string, value: string) =>
      pageQuery({ ...view({ type, category, tag: value }), usage: '' });
    expect(query('post', tag)).toMatchObject({ category, tag });
    expect(query('post', 'bad')).not.toHaveProperty('tag');
    expect(query('post', '')).not.toHaveProperty('tag');
    expect(query('page', tag)).not.toHaveProperty('category');
  });

  it('passes the dashboard expired filter to the Pages request', () => {
    const params = new URLSearchParams('?state=expired');
    const read = (key: string) => params.get(key);
    expect(pageQuery(editorialListView('page', read, true)).state).toBe('expired');
    expect(editorialListView('content', read, true).state).toBe('');
  });

  it('uses publication only by default in a post-only view', () => {
    expect(view({ type: 'post' })).toMatchObject({ sort: 'publication', direction: 'desc' });
    expect(view({ type: 'page' }).sort).toBe('changed');
    expect(view({}).sort).toBe('changed');
    expect(editorialListView('content', key => (key === 'type' ? 'post' : null), true).sort).toBe(
      'changed',
    );
  });

  it.each(['changed', 'publication', 'title'] as const)(
    'round-trips explicit %s ordering',
    sort => {
      const current = view({ type: 'post', sort, direction: 'asc', page: '2' });
      const query = pageQuery({ ...current, usage: '' });
      expect(query).toMatchObject({ type: 'post', sort, direction: 'asc', page: 2 });
      const params = Object.fromEntries(
        Object.entries({ ...query, size: query.pageSize }).map(([key, value]) => [
          key,
          String(value),
        ]),
      );
      expect(view(params)).toEqual(current);
    },
  );
});

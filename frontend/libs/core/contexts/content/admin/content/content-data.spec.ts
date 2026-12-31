import { type ContentItem, type ContentPlacement } from '@basic/api';

import {
  activeFilters,
  CONTENT_STATE_TONES,
  contentParams,
  contentQuery,
  contentScope,
  contentView,
  nextSort,
  placementPath,
  placementUrl,
  proposedUrl,
  publishedButUnplaced,
  resetFilters,
} from './content-data';

const view = (values: Record<string, string>) => contentView(key => values[key] ?? null);

describe('content view in the address', () => {
  it('defaults Posts to publication and preserves explicit changed sorting through reload', () => {
    expect(contentQuery(view({ kind: 'post' }))).toMatchObject({
      sort: 'publication',
      direction: 'desc',
    });
    expect(view({ kind: 'page' }).sort).toBe('changed');
    for (const sort of ['changed', 'publication', 'title'] as const) {
      const current = view({ kind: 'post', sort, dir: 'asc' });
      const params = contentParams(current);
      expect(contentView(key => params[key] ?? null)).toEqual(current);
      expect(contentQuery(current)).toMatchObject({ sort, direction: 'asc' });
    }
  });

  it('retains Trash in normalized editor return context and preserves size on filter reset', () => {
    const current = view({
      status: 'trash',
      kind: 'post',
      q: 'Example',
      language: 'de',
      size: '50',
      page: '2',
    });
    expect(contentQuery(current)).toMatchObject({ status: 'trash', page: 2, pageSize: 50 });
    const params = contentParams(current);
    expect(contentView(key => params[key] ?? null)).toEqual(current);
    expect(contentParams({ ...current, ...resetFilters('') })).toMatchObject({
      status: null,
      page: null,
      size: '50',
    });
  });
  it.each([25, 50, 100])(
    'round-trips size %s with every allowlisted filter and sort field',
    size => {
      const current = view({
        size: String(size),
        page: '2',
        tag: 'tag',
        q: 'Example',
        kind: 'page',
        status: 'draft',
        language: 'de',
        notPlaced: '1',
        sort: 'title',
        dir: 'asc',
        unsafe: 'ignored',
      });
      const params = contentParams(current);
      expect(contentView(key => params[key] ?? null)).toEqual(current);
      expect(contentQuery(current)).toMatchObject({
        pageSize: size,
        page: 2,
        tag: 'tag',
        search: 'Example',
        kind: 'page',
        status: 'draft',
        language: 'de',
        notPlaced: true,
        sort: 'title',
        direction: 'asc',
      });
      expect(params['unsafe']).toBeUndefined();
      expect(contentParams({ ...current, ...resetFilters('') })['size']).toBe(String(size));
    },
  );

  it.each(['20', '0', 'all', '101', '050', '50.5', '50px', ' 50', '999999999999'])(
    'bounds malformed or unsupported size %s',
    size => {
      expect(contentQuery(view({ size })).pageSize).toBe(25);
    },
  );

  it('keeps a tag through API queries, sorting and pagination and removes it on reset', () => {
    const tag = '019abaaa-0000-7000-8000-000000000001';
    const current = view({ tag, q: 'Example', page: '2', sort: 'title' });
    expect(contentQuery(current)).toMatchObject({ tag, search: 'Example', page: 2, sort: 'title' });
    expect(contentParams(current)['tag']).toBe(tag);
    expect(activeFilters(current, '')[0]).toEqual({ key: 'tag', value: tag });
    expect(contentParams(resetFilters(''))['tag']).toBeNull();
  });
  it('maps each publication state to its badge tone', () => {
    expect(CONTENT_STATE_TONES).toEqual({
      trash: 'neutral',
      published: 'success',
      scheduled: 'info',
      draft: 'warning',
      expired: 'neutral',
    });
  });

  it('keeps the expired filter in the address and active chips', () => {
    const expired = view({ status: 'expired' });
    expect(contentQuery(expired).status).toBe('expired');
    expect(activeFilters(expired, '')).toEqual([{ key: 'status', value: 'expired' }]);
    expect(contentParams(expired)['status']).toBe('expired');
  });

  it('reads only valid values and falls back to the defaults', () => {
    expect(view({})).toEqual({
      tag: '',
      kind: '',
      search: '',
      status: '',
      language: '',
      notPlaced: false,
      sort: 'changed',
      direction: 'desc',
      page: 1,
      pageSize: 25,
    });
    expect(
      view({
        kind: 'post',
        q: 'hello',
        status: 'draft',
        language: 'de',
        notPlaced: '1',
        sort: 'title',
        dir: 'asc',
        page: '3',
      }),
    ).toMatchObject({
      kind: 'post',
      search: 'hello',
      status: 'draft',
      language: 'de',
      notPlaced: true,
      sort: 'title',
      direction: 'asc',
      page: 3,
    });
    expect(view({ status: 'x', language: 'xx', sort: 'drop table', page: '-4' })).toMatchObject({
      status: '',
      language: '',
      sort: 'changed',
      page: 1,
    });
    expect(view({ q: 'a'.repeat(300) }).search).toHaveLength(100);
    expect(contentQuery(view({ page: '999999' })).page).toBe(100000);
  });

  it('queries both kinds by default and persists either explicit type through the URL', () => {
    expect(contentQuery(view({}))).toMatchObject({ kind: '', pageSize: 25 });
    for (const kind of ['page', 'post'] as const) {
      const current = view({ kind, q: 'Example', language: 'fr', page: '4' });
      const params = contentParams(current);
      expect(params['kind']).toBe(kind);
      expect(contentView(key => params[key] ?? null)).toEqual(current);
      expect(contentQuery(current)).toMatchObject({ kind, search: 'Example', page: 4 });
    }
    expect(view({ kind: 'invalid' }).kind).toBe('');
  });

  it('filters both types by placement and defaults untyped links to pages', () => {
    expect(view({ notPlaced: '1' })).toMatchObject({ kind: 'page', notPlaced: true });
    expect(view({ kind: 'post', notPlaced: '1' })).toMatchObject({
      kind: 'post',
      notPlaced: true,
    });
    expect(contentQuery(view({ kind: 'page', notPlaced: '1' }))).toMatchObject({
      kind: 'page',
      notPlaced: true,
    });
  });

  it('omits empty filters and retains explicit sorting in the address', () => {
    expect(
      contentParams({
        kind: '',
        search: '  ',
        status: '',
        notPlaced: false,
        sort: 'changed',
        direction: 'desc',
        page: 1,
      }),
    ).toEqual({
      kind: null,
      q: null,
      status: null,
      notPlaced: null,
      sort: 'changed',
      dir: null,
      page: null,
    });
    expect(
      contentParams({
        kind: 'post',
        search: ' x ',
        status: 'draft',
        notPlaced: true,
        sort: 'title',
        direction: 'asc',
        page: 2,
      }),
    ).toEqual({
      kind: 'post',
      q: 'x',
      status: 'draft',
      notPlaced: '1',
      sort: 'title',
      dir: 'asc',
      page: '2',
    });
  });
});

describe('sorting and filters', () => {
  it('reverses the sorted column, starts others ascending and the date newest first', () => {
    expect(nextSort({ sort: 'changed', direction: 'desc' }, 'changed')).toEqual({
      sort: 'changed',
      direction: 'asc',
    });
    expect(nextSort({ sort: 'changed', direction: 'desc' }, 'title')).toEqual({
      sort: 'title',
      direction: 'asc',
    });
    expect(nextSort({ sort: 'title', direction: 'asc' }, 'changed')).toEqual({
      sort: 'changed',
      direction: 'desc',
    });
  });

  it('lists every active filter and resets all of them at once', () => {
    const current = view({ q: 'x', status: 'draft', language: 'de', notPlaced: '1', kind: 'page' });
    expect(activeFilters(current, '').map(row => row.key)).toEqual([
      'kind',
      'search',
      'status',
      'language',
      'notPlaced',
    ]);
    expect(activeFilters(view({ kind: 'post' }), '')).toEqual([{ key: 'kind', value: 'post' }]);
    expect(activeFilters(view({}), '')).toEqual([]);
    expect(resetFilters('')).toEqual({
      tag: '',
      kind: '',
      search: '',
      status: '',
      language: '',
      notPlaced: false,
      page: 1,
    });
  });

  it('takes the kind of Pages and Posts as the scope: no filter, and a reset keeps it', () => {
    const posts = view({ kind: 'post', q: 'x' });
    expect(activeFilters(posts, 'post')).toEqual([{ key: 'search', value: 'x' }]);
    expect(activeFilters(view({ kind: 'post' }), 'post')).toEqual([]);
    expect(contentQuery({ ...posts, ...resetFilters('post') })).toMatchObject({ kind: 'post' });
    expect(['page', 'post', 'other', undefined].map(contentScope)).toEqual([
      'page',
      'post',
      '',
      '',
    ]);
  });
});

describe('placements', () => {
  const place: ContentPlacement = {
    entryId: 'e',
    root: 'nav:main',
    rootLabels: { en: 'Header', de: 'Hauptmenü' },
    path: [
      { id: 'a', labels: { en: 'About', de: 'Über uns' } },
      { id: 'b', labels: { en: 'Team' } },
    ],
    urls: { en: '/en/about/team', de: '/de/ueber-uns/team' },
  };

  it('writes the path in the admin language and falls back per label', () => {
    expect(placementPath(place, 'de')).toBe('Hauptmenü › Über uns › Team');
    expect(placementPath(place, 'en')).toBe('Header › About › Team');
    expect(placementPath({ root: 'nav:main', hidden: true }, 'en')).toBe('');
  });

  it('names the public address in the language, or the first language that has one', () => {
    expect(placementUrl(place, 'de')).toBe('/de/ueber-uns/team');
    expect(placementUrl({ ...place, urls: { en: '/en/x' } }, 'de')).toBe('/en/x');
    expect(placementUrl({ ...place, urls: {} }, 'de')).toBe('');
    expect(placementUrl({ ...place, urls: { de: '/de/hallo-welt' } }, 'de')).toBe('/de/hallo-welt');
  });

  const item = (
    patch: Partial<ContentItem>,
  ): Pick<ContentItem, 'publicationState' | 'placements' | 'appearsIn' | 'kind'> => ({
    kind: 'page',
    publicationState: 'published',
    placements: [],
    appearsIn: [],
    ...patch,
  });

  it('hints only for published or scheduled content that has no place', () => {
    expect(publishedButUnplaced(item({}))).toBe(true);
    expect(publishedButUnplaced(item({ publicationState: 'scheduled' }))).toBe(true);
    expect(publishedButUnplaced(item({ publicationState: 'draft' }))).toBe(false);
    expect(publishedButUnplaced({ ...item({}), trashed: true })).toBe(false);
    expect(publishedButUnplaced(item({ placements: [place] }))).toBe(false);
    expect(publishedButUnplaced(item({ kind: 'post' }))).toBe(true);
    for (const publicationState of ['scheduled', 'expired'] as const) {
      expect(publishedButUnplaced(item({ kind: 'post', publicationState }))).toBe(false);
    }
    expect(
      publishedButUnplaced(
        item({ kind: 'post', appearsIn: [{ pageId: 'l', labels: {}, urls: {} }] }),
      ),
    ).toBe(false);
  });

  it('shows the proposed public path once: root, Group with and without its name, listing', () => {
    expect(proposedUrl({ de: '/de/draft-check' }, 'de')).toBe('/de/draft-check');
    expect(proposedUrl({ de: '/de/magazin/draft-check' }, 'de')).toBe('/de/magazin/draft-check');
    expect(proposedUrl({ de: '/de/top-news/draft-check' }, 'de')).toBe('/de/top-news/draft-check');
    expect(proposedUrl({ en: '/en/x' }, 'de')).toBe('/en/x');
    expect(proposedUrl({ de: '//de//x' }, 'de')).toBe('/de/x');
    expect(proposedUrl({}, 'de')).toBe('');
  });
});

import { DEFAULT_MEDIA_PAGE_SIZE, MEDIA_PAGE_SIZES } from '@basic/api';

import {
  MEDIA_LIST_PROFILE,
  adminListPageSize,
  changeAdminListSize,
  contactCampaignListProfile,
  normalizeAdminListRoute,
  resetAdminListPage,
  resolveAdminListState,
  standardListProfile,
} from './admin-list-state';

const malformed: readonly unknown[] = [
  undefined,
  null,
  '',
  ' ',
  ' 20',
  '20 ',
  '20\n',
  '20px',
  '2e1',
  '0x14',
  '+20',
  '020',
  '20.0',
  '20.5',
  'all',
  '-20',
  0,
  -20,
  20.5,
  Number.NaN,
  Infinity,
  Number.MAX_SAFE_INTEGER + 1,
  ['20'],
  { toString: () => '20' },
];
const profiles = [
  { list: standardListProfile(25), options: [20, 25, 50, 100], fallback: 25 },
  { list: contactCampaignListProfile(50), options: [20, 25, 50], fallback: 50 },
  { list: MEDIA_LIST_PROFILE, options: [...MEDIA_PAGE_SIZES], fallback: DEFAULT_MEDIA_PAGE_SIZE },
];

describe('admin list state', () => {
  it.each(profiles)(
    'validates the profile with default $fallback',
    ({ list, options, fallback }) => {
      expect(list.options).toEqual(options);
      expect(resolveAdminListState(list, {})).toEqual({
        page: 1,
        size: fallback,
        sizeSource: 'default',
      });
      for (const size of options) {
        for (const raw of [size, String(size)]) {
          expect(resolveAdminListState(list, { page: '999999', size: raw })).toEqual({
            page: 999999,
            size,
            sizeSource: 'explicit',
          });
        }
      }
      for (const raw of [...malformed, 21, 1000]) {
        expect(adminListPageSize(raw, list)).toBeUndefined();
        expect(resolveAdminListState(list, { size: raw }).size).toBe(fallback);
      }
    },
  );

  it.each([standardListProfile, contactCampaignListProfile])(
    'requires a supported explicit default',
    create => {
      for (const size of [20, 25, 50]) expect(create(size).defaultSize).toBe(size);
      for (const size of [0, 24, 96, 20.5, Number.NaN]) {
        expect(() => create(size)).toThrow('Unsupported default page size');
      }
      expect(() => {
        Reflect.apply(create, undefined, []);
      }).toThrow('Unsupported default page size');
    },
  );

  it('keeps the standard-only 100 choice out of contact/campaign and Media requests', () => {
    expect(standardListProfile(100).defaultSize).toBe(100);
    expect(() => contactCampaignListProfile(100)).toThrow('Unsupported default page size');
    for (const list of [contactCampaignListProfile(20), MEDIA_LIST_PROFILE]) {
      expect(resolveAdminListState(list, { size: '100' }, '100').size).toBe(20);
    }
  });

  it.each([...malformed, '01', '1\n', '1.5', '1000000', 1000000])('bounds raw page %p', page => {
    expect(resolveAdminListState(MEDIA_LIST_PROFILE, { page, size: '48' })).toEqual({
      page: 1,
      size: 48,
      sizeSource: 'explicit',
    });
  });

  it.each(profiles)(
    'resolves URL and local/input precedence with default $fallback',
    ({ list, fallback }) => {
      expect(resolveAdminListState(list, { page: 2, size: 20 }, 50)).toEqual({
        page: 2,
        size: 20,
        sizeSource: 'explicit',
      });
      expect(resolveAdminListState(list, { size: 'all' }, '20')).toEqual({
        page: 1,
        size: 20,
        sizeSource: 'preference',
      });
      expect(resolveAdminListState(list, { size: 'all' }, '20px').size).toBe(fallback);
      const names = { page: 'ownedPage', size: 'ownedSize' };
      const routed = normalizeAdminListRoute({ ownedPage: '2', ownedSize: '20' }, names, list, 50);
      expect(routed.state).toEqual(resolveAdminListState(list, { page: 2, size: 20 }, 50));
      expect(routed.needsCanonicalization).toBe(false);
      expect(normalizeAdminListRoute({}, names, list, '20').state.size).toBe(20);
      expect(normalizeAdminListRoute({ ownedSize: 'all' }, names, list, 'all').state.size).toBe(
        fallback,
      );
    },
  );

  it('canonicalizes once with caller-owned names and preserves unrelated context', () => {
    const names = { page: 'assetPage', size: 'assetLimit' };
    const context = Object.freeze({
      q: 'canary-filter',
      otherPage: '8',
      assetPage: '01',
      assetLimit: 'all',
    });
    const result = normalizeAdminListRoute(context, names, MEDIA_LIST_PROFILE, '48');
    expect(result.state).toEqual({ page: 1, size: 48, sizeSource: 'preference' });
    expect(result.queryParams).toEqual({ ...context, assetPage: '1', assetLimit: '48' });
    expect(result.needsCanonicalization).toBe(true);
    expect(
      normalizeAdminListRoute(result.queryParams, names, MEDIA_LIST_PROFILE).needsCanonicalization,
    ).toBe(false);
    expect(context.assetPage).toBe('01');
  });

  it('returns atomic size and filter resets for only the owned list without mutating local/outer state', () => {
    const names = { page: 'page', size: 'limit' };
    const context = Object.freeze({
      page: 7,
      limit: 20,
      q: 'canary-filter',
      sort: 'name',
      otherPage: 9,
      otherSize: 25,
    });
    const changed = changeAdminListSize(context, names, MEDIA_LIST_PROFILE, '48');
    expect(changed).toEqual({ ...context, page: 1, limit: 48 });
    expect(changeAdminListSize(context, names, MEDIA_LIST_PROFILE, 'all')).toBe(context);
    expect(normalizeAdminListRoute(changed, names, MEDIA_LIST_PROFILE).needsCanonicalization).toBe(
      false,
    );
    expect(
      resetAdminListPage(changed, names, MEDIA_LIST_PROFILE, { q: 'updated', sort: 'date' }),
    ).toEqual({
      ...changed,
      page: 1,
      q: 'updated',
      sort: 'date',
      limit: 48,
    });
    expect(context).toEqual({
      page: 7,
      limit: 20,
      q: 'canary-filter',
      sort: 'name',
      otherPage: 9,
      otherSize: 25,
    });
  });

  it.each([undefined, 'all', 100, ['48']])(
    'does not copy unsupported size %p through a filter reset',
    size => {
      const next = resetAdminListPage(
        { page: 3, limit: size, otherPage: 9 },
        { page: 'page', size: 'limit' },
        MEDIA_LIST_PROFILE,
        { q: 'updated', limit: 1000 },
      );
      expect(next).toEqual({ page: 1, otherPage: 9, q: 'updated' });
      expect(Object.hasOwn(next, 'limit')).toBe(false);
    },
  );

  it('retains the owned size when filter changes carry conflicting paging keys', () => {
    const names = { page: 'ownedPage', size: 'ownedSize' };
    const context = Object.freeze({
      ownedPage: 7,
      ownedSize: 50,
      otherPage: 9,
      q: 'before',
    });
    const next = resetAdminListPage(context, names, standardListProfile(25), {
      ownedPage: 99,
      ownedSize: 100,
      q: 'after',
    });
    expect(next).toEqual({ ownedPage: 1, ownedSize: 50, otherPage: 9, q: 'after' });
    expect(context).toEqual({
      ownedPage: 7,
      ownedSize: 50,
      otherPage: 9,
      q: 'before',
    });
  });

  it('accepts valid numeric paging values without canonicalization', () => {
    const names = { page: 'ownedPage', size: 'ownedSize' };
    const context = Object.freeze({
      ownedPage: 7,
      ownedSize: 50,
      otherPage: 9,
      q: 'before',
    });
    const result = normalizeAdminListRoute(context, names, standardListProfile(25));
    expect(result.state).toEqual({ page: 7, size: 50, sizeSource: 'explicit' });
    expect(result.queryParams).toEqual({
      ownedPage: '7',
      ownedSize: '50',
      otherPage: 9,
      q: 'before',
    });
    expect(result.needsCanonicalization).toBe(false);
    const again = normalizeAdminListRoute(result.queryParams, names, standardListProfile(25));
    expect(again.state).toEqual({ page: 7, size: 50, sizeSource: 'explicit' });
    expect(again.needsCanonicalization).toBe(false);
  });
});

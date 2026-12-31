import { DOCUMENT } from '@angular/common';
import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import {
  ADMIN_LIST_IDS,
  type AdminListId,
  AdminListPreferences,
  MEDIA_LIST_ID,
} from './admin-list-preferences';
import { MEDIA_LIST_PROFILE, resolveAdminListState, standardListProfile } from './admin-list-state';

describe('admin list preferences', () => {
  const profile = standardListProfile(25);
  let values: Map<string, string>;
  let storage: { getItem: jest.Mock; setItem: jest.Mock; removeItem: jest.Mock };
  beforeEach(() => {
    values = new Map();
    storage = {
      getItem: jest.fn((key: string) => values.get(key) ?? null),
      setItem: jest.fn((key: string, value: string) => values.set(key, value)),
      removeItem: jest.fn((key: string) => values.delete(key)),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: { defaultView: { localStorage: storage } } }],
    });
  });

  it('isolates two accounts and stable list identities in one service lifetime', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    for (const [account, list, size] of [
      ['one', 'newsletter-subscribers', 20],
      ['one', 'newsletter-campaigns', 50],
      ['two', 'newsletter-subscribers', 100],
      ['two', 'newsletter-campaigns', 25],
      ['one', 'contact-inbox', 25],
      ['one', 'mail-suppressions', 100],
      ['two', 'contact-inbox', 50],
      ['two', 'mail-suppressions', 20],
    ] as const)
      preferences.write(account, list, profile, size);
    for (const account of ['one', 'two', 'one']) {
      expect(preferences.read(account, 'newsletter-subscribers', profile)).toBe(
        account === 'one' ? 20 : 100,
      );
      expect(preferences.read(account, 'newsletter-campaigns', profile)).toBe(
        account === 'one' ? 50 : 25,
      );
      expect(preferences.read(account, 'contact-inbox', profile)).toBe(account === 'one' ? 25 : 50);
      expect(preferences.read(account, 'mail-suppressions', profile)).toBe(
        account === 'one' ? 100 : 20,
      );
    }
    expect([...values.values()]).toEqual(['20', '50', '100', '25', '25', '100', '50', '20']);
    expect(values.get('bx_admin_list_page_size:contact-inbox:one')).toBe('25');
    expect(values.get('bx_admin_list_page_size:mail-suppressions:one')).toBe('100');
    preferences.write('b:c', 'newsletter-subscribers', profile, 20);
    expect(values.get('bx_admin_list_page_size:newsletter-subscribers:b%3Ac')).toBe('20');
    expect(preferences.read('b:c', 'newsletter-subscribers', profile)).toBe(20);
  });

  it('stores the outbox size under its own stable key', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    preferences.write('one', 'mail-outbox', profile, 50);
    expect(values.get('bx_admin_list_page_size:mail-outbox:one')).toBe('50');
    expect(preferences.read('one', 'mail-outbox', profile)).toBe(50);
  });

  it('restricts list identities to the exported stable catalogue', () => {
    expect(Object.values(ADMIN_LIST_IDS)).toEqual([
      'media',
      'media-folders',
      'content',
      'pages',
      'users',
      'tags',
      'categories',
      'newsletter-subscribers',
      'newsletter-campaigns',
      'campaign-recipients',
      'contact-inbox',
      'mail-suppressions',
      'mail-outbox',
    ]);
    // A folder identity must not become a stored list key.
    // @ts-expect-error Arbitrary folder ids are not list identities.
    const folder: AdminListId = 'folder-123';
    expect(folder).toBe('folder-123');
  });

  it('does not read or persist while account or list identity is unset', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    preferences.write('one', 'newsletter-subscribers', profile, 50);
    storage.getItem.mockClear();
    storage.setItem.mockClear();
    for (const account of ['', null, undefined]) {
      expect(preferences.read(account, 'newsletter-subscribers', profile)).toBeUndefined();
      preferences.write(account, 'newsletter-subscribers', profile, 20);
    }
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(preferences.read('one', 'newsletter-subscribers', profile)).toBe(50);
  });

  it('rejects malformed storage and input before resolution or persistence', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    for (const raw of ['all', ' 20', '20\n', '20px', '20.5', '-20', '9007199254740992', '96']) {
      storage.getItem.mockReturnValue(raw);
      const size = preferences.read('one', 'newsletter-subscribers', profile);
      expect(size).toBeUndefined();
      expect(resolveAdminListState(profile, {}, size).size).toBe(25);
      preferences.write('one', 'newsletter-subscribers', profile, raw);
    }
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(values.size).toBe(0);
  });

  it('uses the legacy Media key and stores only a validated size', () => {
    values.set('bx_media_page_size:one', '48');
    const preferences = TestBed.inject(AdminListPreferences);
    expect(preferences.read('one', MEDIA_LIST_ID, MEDIA_LIST_PROFILE)).toBe(48);
    preferences.write('one', MEDIA_LIST_ID, MEDIA_LIST_PROFILE, '96');
    expect([...values.entries()]).toEqual([['bx_media_page_size:one', '96']]);
  });

  it('tolerates blocked reads/writes and absent storage with a resolved default', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    storage.getItem.mockImplementation(() => {
      throw new Error('blocked');
    });
    storage.setItem.mockImplementation(() => {
      throw new Error('blocked');
    });
    preferences.write('one', 'newsletter-subscribers', profile, 50);
    expect(
      resolveAdminListState(profile, {}, preferences.read('one', 'newsletter-subscribers', profile))
        .size,
    ).toBe(25);
    expect(values.size).toBe(0);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: { defaultView: null } }],
    });
    const absent = TestBed.inject(AdminListPreferences);
    absent.write('one', 'newsletter-subscribers', profile, 50);
    expect(
      resolveAdminListState(profile, {}, absent.read('one', 'newsletter-subscribers', profile))
        .size,
    ).toBe(25);
  });

  it('never accesses a browser during SSR, even when its accessor throws', () => {
    const access = jest.fn(() => {
      throw new Error('browser access on server');
    });
    TestBed.overrideProvider(PLATFORM_ID, { useValue: 'server' });
    TestBed.overrideProvider(DOCUMENT, {
      useValue: {
        get defaultView(): never {
          return access();
        },
      },
    });
    const preferences = TestBed.inject(AdminListPreferences);
    preferences.write('one', 'newsletter-subscribers', profile, 50);
    expect(
      resolveAdminListState(profile, {}, preferences.read('one', 'newsletter-subscribers', profile))
        .size,
    ).toBe(25);
    expect(access).not.toHaveBeenCalled();
  });

  it('reads density and hidden columns as defaults when nothing is stored', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    expect(preferences.readDensity('one', 'content')).toBe('comfortable');
    expect(preferences.readHiddenColumns('one', 'content')).toEqual([]);
  });

  it('persists density and hidden columns when the service is created again on the same storage', () => {
    const first = TestBed.inject(AdminListPreferences);
    first.writeDensity('one', 'content', 'compact');
    first.writeHiddenColumns('one', 'content', ['title', 'author']);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: { defaultView: { localStorage: storage } } }],
    });
    const second = TestBed.inject(AdminListPreferences);
    expect(second.readDensity('one', 'content')).toBe('compact');
    expect(second.readHiddenColumns('one', 'content')).toEqual(['title', 'author']);
  });

  it('isolates density and hidden columns by account and list', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    preferences.writeDensity('one', 'content', 'compact');
    preferences.writeHiddenColumns('one', 'content', ['title', 'body']);
    preferences.writeDensity('two', 'content', 'compact');
    preferences.writeHiddenColumns('two', 'content', ['author']);
    preferences.writeDensity('one', 'tags', 'comfortable');
    preferences.writeHiddenColumns('one', 'tags', ['date']);
    expect(preferences.readDensity('one', 'content')).toBe('compact');
    expect(preferences.readHiddenColumns('one', 'content')).toEqual(['title', 'body']);
    expect(preferences.readDensity('two', 'content')).toBe('compact');
    expect(preferences.readHiddenColumns('two', 'content')).toEqual(['author']);
    expect(preferences.readDensity('one', 'tags')).toBe('comfortable');
    expect(preferences.readHiddenColumns('one', 'tags')).toEqual(['date']);
  });

  it('drops duplicate hidden columns and keeps the order of first appearance', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    preferences.writeHiddenColumns('one', 'content', [
      'title',
      'author',
      'title',
      'body',
      'author',
    ]);
    expect(preferences.readHiddenColumns('one', 'content')).toEqual(['title', 'author', 'body']);
  });

  it('ignores non-string hidden column items when writing', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    const mixed: unknown = ['title', 42, 'author'];
    preferences.writeHiddenColumns('one', 'content', mixed as readonly string[]);
    expect(preferences.readHiddenColumns('one', 'content')).toEqual(['title', 'author']);
  });

  it('reads a malformed view entry as the defaults without throwing', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    for (const raw of [
      'not json',
      '{"v":2,"density":"compact","hiddenColumns":["title"]}',
      '{"v":1,"density":48,"hiddenColumns":[]}',
      '{"v":1,"density":"loose","hiddenColumns":[]}',
      '{"v":1,"density":"compact","hiddenColumns":"title"}',
      '{"v":1,"density":"compact","hiddenColumns":["ok",42]}',
      '"a string"',
      '[1,2]',
    ]) {
      values.set('bx_admin_list_page_size:content:one:view', raw);
      expect(preferences.readDensity('one', 'content')).toBe('comfortable');
      expect(preferences.readHiddenColumns('one', 'content')).toEqual([]);
    }
  });

  it('reset removes the page-size and view entries of one list only', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    preferences.write('one', 'content', profile, 50);
    preferences.writeDensity('one', 'content', 'compact');
    preferences.writeHiddenColumns('one', 'content', ['title']);
    preferences.write('one', 'tags', profile, 25);
    preferences.writeDensity('one', 'tags', 'compact');
    preferences.write('two', 'content', profile, 100);
    preferences.writeDensity('two', 'content', 'compact');
    preferences.reset('one', 'content');
    expect(values.has('bx_admin_list_page_size:content:one')).toBe(false);
    expect(values.has('bx_admin_list_page_size:content:one:view')).toBe(false);
    expect(preferences.read('one', 'content', profile)).toBeUndefined();
    expect(preferences.readDensity('one', 'content')).toBe('comfortable');
    expect(preferences.readHiddenColumns('one', 'content')).toEqual([]);
    expect(values.has('bx_admin_list_page_size:tags:one')).toBe(true);
    expect(preferences.read('one', 'tags', profile)).toBe(25);
    expect(preferences.readDensity('one', 'tags')).toBe('compact');
    expect(values.has('bx_admin_list_page_size:content:two')).toBe(true);
    expect(preferences.read('two', 'content', profile)).toBe(100);
    expect(preferences.readDensity('two', 'content')).toBe('compact');
  });

  it('leaves the page-size entry untouched when writing density or hidden columns', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    preferences.write('one', 'content', profile, 50);
    preferences.writeDensity('one', 'content', 'compact');
    expect(values.get('bx_admin_list_page_size:content:one')).toBe('50');
    expect(preferences.read('one', 'content', profile)).toBe(50);
    preferences.writeHiddenColumns('one', 'content', ['title']);
    expect(values.get('bx_admin_list_page_size:content:one')).toBe('50');
    expect(preferences.read('one', 'content', profile)).toBe(50);
  });

  it('writing density keeps the hidden columns and writing columns keeps the density', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    preferences.writeHiddenColumns('one', 'content', ['title', 'author']);
    preferences.writeDensity('one', 'content', 'compact');
    expect(preferences.readDensity('one', 'content')).toBe('compact');
    expect(preferences.readHiddenColumns('one', 'content')).toEqual(['title', 'author']);
    preferences.writeHiddenColumns('one', 'content', ['body']);
    expect(preferences.readDensity('one', 'content')).toBe('compact');
    expect(preferences.readHiddenColumns('one', 'content')).toEqual(['body']);
  });

  it('stores the view entry under the per-list view key for every list including Media', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    preferences.writeDensity('one', MEDIA_LIST_ID, 'compact');
    expect(values.get('bx_admin_list_page_size:media:one:view')).toBe(
      '{"v":1,"density":"compact","hiddenColumns":[]}',
    );
    expect(preferences.readDensity('one', MEDIA_LIST_ID)).toBe('compact');
  });

  it('does not read or write density, columns or reset while account or list is unset', () => {
    const preferences = TestBed.inject(AdminListPreferences);
    storage.getItem.mockClear();
    storage.setItem.mockClear();
    storage.removeItem.mockClear();
    for (const account of ['', null, undefined]) {
      expect(preferences.readDensity(account, 'content')).toBe('comfortable');
      expect(preferences.readHiddenColumns(account, 'content')).toEqual([]);
      preferences.writeDensity(account, 'content', 'compact');
      preferences.writeHiddenColumns(account, 'content', ['title']);
      preferences.reset(account, 'content');
    }
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it('never accesses a browser for density, columns or reset during SSR', () => {
    const access = jest.fn(() => {
      throw new Error('browser access on server');
    });
    TestBed.overrideProvider(PLATFORM_ID, { useValue: 'server' });
    TestBed.overrideProvider(DOCUMENT, {
      useValue: {
        get defaultView(): never {
          return access();
        },
      },
    });
    const preferences = TestBed.inject(AdminListPreferences);
    expect(preferences.readDensity('one', 'content')).toBe('comfortable');
    expect(preferences.readHiddenColumns('one', 'content')).toEqual([]);
    preferences.writeDensity('one', 'content', 'compact');
    preferences.writeHiddenColumns('one', 'content', ['title']);
    preferences.reset('one', 'content');
    expect(access).not.toHaveBeenCalled();
  });
});

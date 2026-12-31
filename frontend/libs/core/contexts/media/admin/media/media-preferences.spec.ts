import { DOCUMENT } from '@angular/common';
import { computed, PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import {
  AdminListPreferences,
  MEDIA_LIST_ID,
} from '../../../../features/admin-layout/admin-list-preferences';
import { MEDIA_LIST_PROFILE } from '../../../../features/admin-layout/admin-list-state';

import { MediaPreferences, mediaPageSize } from './media-preferences';

describe('media view preferences', () => {
  beforeEach(() => document.defaultView?.localStorage.clear());
  it('shares the legacy size preference with the adapter while leaving view storage separate', () => {
    const preferences = TestBed.inject(MediaPreferences);
    const shared = TestBed.inject(AdminListPreferences);
    shared.write('one', MEDIA_LIST_ID, MEDIA_LIST_PROFILE, 48);
    expect(preferences.readPageSize('one')).toBe(48);
    preferences.write('one', 'list');
    preferences.writePageSize('one', 96);
    expect(shared.read('one', MEDIA_LIST_ID, MEDIA_LIST_PROFILE)).toBe(96);
    expect(document.defaultView?.localStorage.getItem('bx_media_page_size:one')).toBe('96');
    expect(document.defaultView?.localStorage.getItem('bx_media_view:one')).toBe('list');
    for (const raw of ['20\n', ['20'], { toString: () => '20' }]) {
      expect(mediaPageSize(raw)).toBeUndefined();
    }
  });
  it('persists an allowed page size across service recreation and isolates operators', () => {
    const preferences = TestBed.inject(MediaPreferences);
    for (const size of [20, 24, 48, 96]) {
      preferences.writePageSize('one', size);
      expect(preferences.readPageSize('one')).toBe(size);
    }
    TestBed.resetTestingModule();
    expect(TestBed.inject(MediaPreferences).readPageSize('one')).toBe(96);
    expect(TestBed.inject(MediaPreferences).readPageSize('two')).toBe(20);
    expect(TestBed.inject(MediaPreferences).readPageSize('')).toBe(20);
    const storage = TestBed.inject(DOCUMENT).defaultView?.localStorage;
    storage?.setItem('bx_media_page_size:two', '100');
    expect(TestBed.inject(MediaPreferences).readPageSize('two')).toBe(20);
    TestBed.inject(MediaPreferences).writePageSize('one', 25);
    expect(TestBed.inject(MediaPreferences).readPageSize('one')).toBe(96);
  });
  it('shares validated folder sizes reactively per account, independent of assets and anonymous controls', () => {
    const preferences = TestBed.inject(MediaPreferences);
    const size = computed(() => preferences.readFolderPageSize('one'));
    expect(size()).toBe(20);
    for (const value of [20, 24, 48, 96]) {
      preferences.writeFolderPageSize('one', value);
      expect(size()).toBe(value);
    }
    preferences.writeFolderPageSize('one', 25);
    preferences.writeFolderPageSize('', 48);
    expect(size()).toBe(96);
    expect(preferences.readFolderPageSize('two')).toBe(20);
    expect(preferences.readFolderPageSize('')).toBe(20);
    expect(preferences.readPageSize('one')).toBe(20);
    expect(document.defaultView?.localStorage.getItem('bx_media_page_size:one')).toBeNull();
    expect(
      document.defaultView?.localStorage.getItem('bx_admin_list_page_size:media-folders:one'),
    ).toBe('96');
    TestBed.resetTestingModule();
    expect(TestBed.inject(MediaPreferences).readFolderPageSize('one')).toBe(96);
  });
  it('isolates signed-in users and validates stored values', () => {
    const preferences = TestBed.inject(MediaPreferences);
    preferences.write('one', 'list');
    expect(preferences.read('one')).toBe('list');
    expect(preferences.read('two')).toBe('grid');
    TestBed.inject(DOCUMENT).defaultView?.localStorage.setItem('bx_media_view:two', 'invalid');
    expect(preferences.read('two')).toBe('grid');
    expect(preferences.read('')).toBe('grid');
  });
  it('tolerates unavailable storage', () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: {
              get localStorage(): never {
                throw new Error('denied');
              },
            },
          },
        },
      ],
    });
    const preferences = TestBed.inject(MediaPreferences);
    expect(preferences.read('one')).toBe('grid');
    expect(() => preferences.write('one', 'list')).not.toThrow();
    expect(preferences.readPageSize('one')).toBe(20);
    expect(() => preferences.writePageSize('one', 48)).not.toThrow();
    preferences.writeFolderPageSize('one', 48);
    expect(preferences.readFolderPageSize('one')).toBe(48);
  });
  it('persists stored views across service recreation per account', () => {
    const preferences = TestBed.inject(MediaPreferences);
    preferences.write('one', 'list');
    preferences.write('two', 'list');
    TestBed.resetTestingModule();
    expect(TestBed.inject(MediaPreferences).read('one')).toBe('list');
    expect(TestBed.inject(MediaPreferences).read('two')).toBe('list');
    TestBed.inject(MediaPreferences).write('one', 'grid');
    TestBed.resetTestingModule();
    expect(TestBed.inject(MediaPreferences).read('one')).toBe('grid');
    expect(TestBed.inject(MediaPreferences).read('two')).toBe('list');
  });
  it('treats a throwing getItem as unavailable storage', () => {
    const getItem = jest.fn(() => {
      throw new Error('read failed');
    });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: {
              localStorage: { getItem },
            },
          },
        },
      ],
    });
    const preferences = TestBed.inject(MediaPreferences);
    expect(preferences.read('one')).toBe('grid');
    expect(getItem).toHaveBeenCalledTimes(1);
    expect(getItem).toHaveBeenCalledWith('bx_media_view:one');
  });
  it('catches a throwing setItem and keeps stored views readable', () => {
    const setItem = jest.fn(() => {
      throw new Error('write failed');
    });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: {
              localStorage: {
                getItem: () => 'list',
                setItem,
              },
            },
          },
        },
      ],
    });
    const preferences = TestBed.inject(MediaPreferences);
    expect(() => preferences.write('one', 'grid')).not.toThrow();
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith('bx_media_view:one', 'grid');
    expect(preferences.read('one')).toBe('list');
  });
  it('tolerates a document without a default view', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: { defaultView: null } }],
    });
    const preferences = TestBed.inject(MediaPreferences);
    expect(preferences.read('one')).toBe('grid');
    expect(() => preferences.write('one', 'list')).not.toThrow();
  });
  it('skips storage access for an empty user id', () => {
    const getItem = jest.fn(() => 'list');
    const setItem = jest.fn();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: {
              localStorage: { getItem, setItem },
            },
          },
        },
      ],
    });
    const preferences = TestBed.inject(MediaPreferences);
    expect(preferences.read('')).toBe('grid');
    preferences.write('', 'list');
    expect(getItem).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });
  it('never accesses browser storage during SSR', () => {
    const access = jest.fn(() => {
      throw new Error('browser access on server');
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'server' },
        {
          provide: DOCUMENT,
          useValue: {
            get defaultView(): never {
              return access();
            },
          },
        },
      ],
    });
    const preferences = TestBed.inject(MediaPreferences);
    preferences.write('one', 'list');
    preferences.writePageSize('one', 48);
    expect(preferences.read('one')).toBe('grid');
    expect(preferences.readPageSize('one')).toBe(20);
    expect(preferences.readFolderPageSize('one')).toBe(20);
    expect(access).not.toHaveBeenCalled();
  });
});

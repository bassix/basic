import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';

import { AdminContentApi, type ContentList } from './content';

it.each(['', 'trash'] as const)('preserves server trash counts for the %s view', status => {
  const response: ContentList = {
    items: [],
    page: 1,
    pages: 1,
    total: status === 'trash' ? 4 : 2,
    pageSize: 25,
    routesRevision: '',
    trashTotal: 4,
    trashTruncated: false,
  };
  const get = jest.fn(() => of(response));
  TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { get } }] });
  const received = jest.fn();
  TestBed.inject(AdminContentApi).list({ status }).subscribe(received);
  expect(get).toHaveBeenCalledWith(
    '/api/admin/content',
    status === 'trash' ? { status: 'trash' } : {},
    { cache: false },
  );
  expect(received).toHaveBeenCalledWith(response);
});

it.each([50, 100])(
  'sends bounded size %s and reads detail independently of list paging',
  pageSize => {
    const get = jest.fn(() => of({}));
    const post = jest.fn();
    const remove = jest.fn();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiClient, useValue: { get, post, delete: remove } }],
    });
    const api = TestBed.inject(AdminContentApi);
    api.list({ page: 3, pageSize, kind: 'page', notPlaced: true });
    expect(get).toHaveBeenLastCalledWith(
      '/api/admin/content',
      { page: 3, pageSize, kind: 'page', notPlaced: 'true' },
      { cache: false },
    );
    api.get('content/id');
    expect(get).toHaveBeenLastCalledWith('/api/admin/content/content%2Fid', {}, { cache: false });
    expect(post).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  },
);

it('sends the tag UUID with the other Content filters and omits a cleared tag', () => {
  const get = jest.fn(() => of({}));
  TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: { get } }] });
  const api = TestBed.inject(AdminContentApi);
  const tag = '019abaaa-0000-7000-8000-000000000001';
  api.list({ tag, search: 'Example', page: 2 });
  expect(get).toHaveBeenLastCalledWith(
    '/api/admin/content',
    { tag, search: 'Example', page: 2 },
    { cache: false },
  );
  api.list({ tag: '' });
  expect(get).toHaveBeenLastCalledWith('/api/admin/content', {}, { cache: false });
});

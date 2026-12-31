import { convertToParamMap } from '@angular/router';

import { type ContactReplyStatus } from '../api';

import {
  attachmentSize,
  contactCountKey,
  inboxContext,
  requestState,
  statusOf,
} from './contact-data';

describe('Contact worklist state', () => {
  it.each([
    ['spam', 'outgoing', 'failed', 'state.spam', 'warning'],
    ['done', 'outgoing', 'unknown', 'state.done', 'success'],
    ['read', 'outgoing', 'failed', 'state.replyFailed', 'error'],
    ['new', 'outgoing', 'cancelled', 'state.replyFailed', 'error'],
    ['read', 'outgoing', 'unknown', 'state.replyUnknown', 'warning'],
    ['read', 'outgoing', 'unavailable', 'state.replyUnknown', 'warning'],
    ['read', 'incoming', 'received', 'state.customerReplied', 'warning'],
    ['new', 'outgoing', 'accepted', 'state.answered', 'success'],
  ] as const)('prioritizes %s / %s / %s', (status, direction, delivery, key, tone) => {
    expect(
      requestState({
        status,
        lastReply: {
          direction,
          status: delivery as ContactReplyStatus,
          createdAt: '2031-03-02T12:00:00Z',
        },
      }),
    ).toEqual({ key: 'admin.contact.' + key, tone });
  });

  it('keeps New and marks an opened request as Needs reply when reply metadata is absent', () => {
    expect(requestState({ status: 'new' })).toEqual({
      key: 'admin.contact.state.new',
      tone: 'info',
    });
    expect(requestState({ status: 'read' })).toEqual({
      key: 'admin.contact.state.needsReply',
      tone: 'neutral',
    });
  });

  it.each([
    ['en', 0, 'other'],
    ['en', 1, 'one'],
    ['de', 1, 'one'],
    ['de', 2, 'other'],
    ['es', 1, 'one'],
    ['es', 2, 'other'],
    ['fr', 0, 'one'],
    ['fr', 1, 'one'],
    ['fr', 2, 'other'],
    ['it', 1, 'one'],
    ['it', 2, 'other'],
    ['nl', 1, 'one'],
    ['nl', 2, 'other'],
    ['pl', 0, 'many'],
    ['pl', 1, 'one'],
    ['pl', 2, 'few'],
    ['pl', 5, 'many'],
    ['pl', 12, 'many'],
    ['pl', 22, 'few'],
    ['pl', 1.5, 'other'],
  ] as const)('selects %s / %s as %s', (locale, count, category) => {
    expect(contactCountKey('admin.contact.matchingCount', count, locale)).toBe(
      `admin.contact.matchingCount.${category}`,
    );
    expect(contactCountKey('admin.contact.bulk.selected', count, locale)).toBe(
      `admin.contact.bulk.selected.${category}`,
    );
  });

  it('defaults to Open and preserves dashboard filters without accepting arbitrary return addresses', () => {
    expect(statusOf('all')).toBe('all');
    const related = {
      status: 'all',
      customer: '018ff121-099a-70fb-8111-831aa1911141',
      member: '018ff121-099a-70fb-8111-831aa1911142',
    };
    expect(inboxContext(convertToParamMap(related))).toEqual(related);
    expect(
      inboxContext(convertToParamMap({ customer: '', member: [related.member, related.member] })),
    ).toEqual({ status: 'open', customer: 'invalid', member: 'invalid' });
    expect(statusOf(null)).toBe('open');
    expect(statusOf('invalid')).toBe('open');
    expect(
      inboxContext(
        convertToParamMap({ status: 'open', assignment: 'mine', return: 'https://evil.invalid' }),
      ),
    ).toEqual({ status: 'open', assignment: 'mine' });
    expect(statusOf('new')).toBe('new');
    expect(
      inboxContext(convertToParamMap({ status: 'new', page: '2', assignment: 'mine' })),
    ).toEqual({
      status: 'new',
      page: 2,
      assignment: 'mine',
    });
    expect(statusOf('read')).toBe('read');
  });

  it.each(['20', '25', '50', '100', '0', '25.0', '2e1', '9999999', ['20', '50']])(
    'forwards only a single approved size (%p) and no foreign paging or return state',
    size => {
      const context = inboxContext(
        convertToParamMap({
          size,
          page: '999999',
          return: '//evil.invalid',
          conversationPage: '4',
          other: 'x',
        }),
      );
      expect(context).toEqual({
        status: 'open',
        page: 999999,
        ...(['20', '25', '50'].includes(String(size)) ? { size: Number(size) } : {}),
      });
    },
  );

  it.each(['0', '1000000', '1.5', '1e2', ['1', '2']])(
    'rejects an invalid return page (%p)',
    page => {
      expect(inboxContext(convertToParamMap({ page, size: '50' }))).toEqual({
        status: 'open',
        size: 50,
      });
    },
  );

  it('retains only validated list filters through detail and back context', () => {
    expect(
      inboxContext(
        convertToParamMap({
          status: 'read',
          assignment: 'mine',
          page: '3',
          size: '25',
          sort: 'subject',
          direction: 'asc',
          search: '  roof  ',
          from: '2031-03-01',
          to: '2031-03-31',
          return: 'https://evil.invalid',
          limit: '999',
          conversationPage: '4',
        }),
      ),
    ).toEqual({
      status: 'read',
      assignment: 'mine',
      page: 3,
      size: 25,
      sort: 'subject',
      direction: 'asc',
      search: 'roof',
      from: '2031-03-01',
      to: '2031-03-31',
    });
    expect(
      inboxContext(
        convertToParamMap({
          status: 'invalid',
          assignment: 'foreign',
          size: '100',
          sort: 'private',
          direction: 'up',
          search: 'x'.repeat(201),
          from: '2031-02-29',
          to: '//evil.invalid',
        }),
        'done',
      ),
    ).toEqual({ status: 'done' });
  });
});

describe('attachment size', () => {
  it.each([
    [0, '1 KB'],
    [1024, '1 KB'],
    [1025, '2 KB'],
    [1048575, '1024 KB'],
    [1048576, '1 MB'],
    [1310720, '1.3 MB'],
    [1572864, '1.5 MB'],
    [2097152, '2 MB'],
  ] as const)('formats %i bytes as %s', (bytes, expected) => {
    expect(attachmentSize(bytes)).toBe(expected);
  });
});

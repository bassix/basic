import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApiError, CALLER_HANDLES_FORBIDDEN } from '@basic/api';
import { firstValueFrom } from 'rxjs';

import {
  ContactRepliesApi,
  ContactRequestsApi,
  contactTopic,
  HttpContactRequestsApi,
} from './contact-requests';

function setup(): { api: ContactRequestsApi; http: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ContactRequestsApi, useClass: HttpContactRequestsApi },
    ],
  });

  return { api: TestBed.inject(ContactRequestsApi), http: TestBed.inject(HttpTestingController) };
}

describe('HttpContactRequestsApi', () => {
  it.each([5, 20, 25, 50])(
    'lists at limit %s and serializes only the given filters',
    async limit => {
      const { api, http } = setup();
      const page = {
        items: [],
        total: 0,
        page: 1,
        pages: 1,
        counts: { new: 0, read: 0, done: 0, spam: 0, trash: 0 },
      };
      const answer = firstValueFrom(
        api.list({
          status: 'open',
          limit,
          page: undefined,
          assignment: undefined,
          search: undefined,
        }),
      );
      const request = http.expectOne(candidate => candidate.url === '/api/admin/contact-requests');

      expect(request.request.method).toBe('GET');
      expect(request.request.params.keys().sort()).toEqual(['limit', 'status']);
      expect(request.request.params.getAll('status')).toEqual(['open']);
      expect(request.request.params.getAll('limit')).toEqual([String(limit)]);
      expect(request.request.transferCache).toBe(false);
      request.flush(page);
      await expect(answer).resolves.toEqual(page);
    },
  );

  it('fails with the ApiError of the refusal', async () => {
    const { api, http } = setup();
    const answer = firstValueFrom(api.list());

    const request = http.expectOne('/api/admin/contact-requests');
    expect(request.request.params.keys()).toEqual([]);
    request.flush(null, { status: 403, statusText: 'Forbidden' });
    await expect(answer).rejects.toEqual(new ApiError(403));
  });

  it('reads one server-ordered conversation window without caching or merging separate histories', async () => {
    const { api, http } = setup();
    const result = firstValueFrom(api.conversation('a/b', 'note:1'));
    const request = http.expectOne(
      '/api/admin/contact-requests/a%2Fb/conversation?limit=20&before=note:1',
    );
    expect(request.request.method).toBe('GET');
    expect(request.request.transferCache).toBe(false);
    const page = { items: [{ id: 'note', kind: 'note' }], total: 21, page: 2, pages: 2 };
    request.flush(page);
    await expect(result).resolves.toEqual(page);
  });

  it('keeps conversation pages at 20 independently of every approved inbox limit', async () => {
    const { api, http } = setup();
    for (const limit of [20, 25, 50]) {
      const list = firstValueFrom(api.list({ page: 3, limit }));
      const inbox = http.expectOne(`/api/admin/contact-requests?page=3&limit=${limit}`);
      inbox.flush({ items: [], total: 0, page: 3, pages: 1 });
      await list;

      for (const before of [undefined, 'entry']) {
        const result = firstValueFrom(api.conversation('a/b', before));
        const request = http.expectOne(
          `/api/admin/contact-requests/a%2Fb/conversation?limit=20${before ? '&before=entry' : ''}`,
        );
        expect(request.request.method).toBe('GET');
        expect(request.request.transferCache).toBe(false);
        const page = { items: [{ id: 'older' }], total: 40, page: 1, pages: 2 };
        request.flush(page);
        await expect(result).resolves.toEqual(page);
      }
    }
    http.verify();
  });

  it('reads one request without the transfer cache and with the id encoded', async () => {
    const { api, http } = setup();
    const answer = firstValueFrom(api.get('a/b'));
    const request = http.expectOne('/api/admin/contact-requests/a%2Fb');

    expect(request.request.method).toBe('GET');
    request.flush({ id: 'a/b' });
    await expect(answer).resolves.toEqual({ id: 'a/b' });
  });

  it('uses bounded team endpoints without sending staff addresses or notes as replies', async () => {
    const { api, http } = setup();
    const list = firstValueFrom(api.list({ assignment: 'mine', page: 2 }));
    const listRequest = http.expectOne(request => request.url === '/api/admin/contact-requests');
    expect(listRequest.request.params.toString()).toBe('assignment=mine&page=2');
    listRequest.flush({
      items: [],
      total: 0,
      page: 2,
      pages: 1,
      counts: { new: 0, read: 0, done: 0, spam: 0, trash: 0 },
    });
    await list;

    const staff = firstValueFrom(api.staff());
    const picker = http.expectOne('/api/admin/contact-staff');
    expect(picker.request.method).toBe('GET');
    picker.flush({ items: [{ id: 'staff-1', label: 'Sam' }] });
    await expect(staff).resolves.toEqual([{ id: 'staff-1', label: 'Sam' }]);

    const assigned = firstValueFrom(api.assign('request-1', 'staff-1'));
    const assignment = http.expectOne('/api/admin/contact-requests/request-1/assignment');
    expect(assignment.request.method).toBe('PATCH');
    expect(assignment.request.body).toEqual({ assigneeId: 'staff-1' });
    assignment.flush({ assignee: { id: 'staff-1', label: 'Sam' } });
    await assigned;

    const saved = firstValueFrom(
      api.addNote('request-1', { id: 'note-1', message: 'private canary' }),
    );
    const note = http.expectOne('/api/admin/contact-requests/request-1/notes');
    expect(note.request.method).toBe('POST');
    expect(note.request.body).toEqual({ id: 'note-1', message: 'private canary' });
    note.flush({ id: 'note-1', message: 'private canary' });
    await saved;

    const activities = firstValueFrom(api.activities('request-1', 2));
    const history = http.expectOne(
      request => request.url === '/api/admin/contact-requests/request-1/activities',
    );
    expect(history.request.params.toString()).toBe('page=2&limit=20');
    history.flush({ items: [], total: 0, page: 2, pages: 1 });
    await activities;
  });

  it('reads aggregate incoming import health without a mailbox identifier', async () => {
    const { api, http } = setup();
    const result = firstValueFrom(api.importStatus());
    const request = http.expectOne('/api/admin/contact-import-status');
    expect(request.request.method).toBe('GET');
    const status = {
      importedCount: 2,
      unmatchedCount: 3,
      state: 'away',
      requestIds: ['a', 'b', 'c'],
      page: 1,
      pages: 1,
      mailboxUnavailable: true,
      lastCheckedAt: null,
    };
    request.flush(status);
    await expect(result).resolves.toEqual(status);
  });

  it('sends sorting with the unresolved ID window', async () => {
    const { api, http } = setup();
    const result = firstValueFrom(api.importStatus(2, 'name', 'asc'));
    const request = http.expectOne(
      '/api/admin/contact-import-status?page=2&sort=name&direction=asc',
    );
    request.flush({ requestIds: ['a'] });
    await expect(result).resolves.toEqual({ requestIds: ['a'] });
  });

  it('requests the next page of unresolved IDs without caching or hiding a refusal', async () => {
    const { api, http } = setup();
    const result = firstValueFrom(api.importStatus(2));
    const request = http.expectOne('/api/admin/contact-import-status?page=2');
    expect(request.request.transferCache).toBe(false);
    request.flush(null, { status: 403, statusText: 'Forbidden' });
    await expect(result).rejects.toEqual(new ApiError(403));
  });

  it.each(['read', 'done'] as const)(
    'echoes microseconds for %s and preserves newer marks from the server',
    async status => {
      const { api, http } = setup();
      const seenAt = '2031-03-02T12:00:00.001009Z';
      const result = firstValueFrom(api.setStatus('a1', status, { seenAt, handleForbidden: true }));
      const request = http.expectOne('/api/admin/contact-requests/a1');
      expect(request.request.body).toEqual({ status, seenAt });
      expect(request.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
      const updated = {
        status,
        replyUpdatedAt: '2031-03-02T12:00:00.001010Z',
        replyWarning: true,
        unreadReply: true,
      };
      request.flush(updated);
      await expect(result).resolves.toEqual(updated);
    },
  );

  it('sends the observed status on opening and returns the current detail', async () => {
    const { api, http } = setup();
    const result = firstValueFrom(api.setStatus('a1', 'read', { openedFrom: 'new' }));
    const request = http.expectOne('/api/admin/contact-requests/a1');
    expect(request.request.body).toEqual({ status: 'read', openedFrom: 'new' });
    request.flush({ status: 'done' });
    await expect(result).resolves.toEqual({ status: 'done' });
  });

  it('never acknowledges replies when marking a request as new', async () => {
    const { api, http } = setup();
    const result = firstValueFrom(
      api.setStatus('a1', 'new', { seenAt: '2031-03-02T12:00:00.001009Z' }),
    );
    const request = http.expectOne('/api/admin/contact-requests/a1');
    expect(request.request.body).toEqual({ status: 'new' });
    request.flush({ status: 'new' });
    await result;
  });

  it('changes the status with a merge patch of the status alone', () => {
    const { api, http } = setup();

    void firstValueFrom(api.setStatus('a1', 'read'));
    const request = http.expectOne('/api/admin/contact-requests/a1');

    expect(request.request.method).toBe('PATCH');
    expect(request.request.headers.get('Content-Type')).toBe('application/merge-patch+json');
    expect(request.request.body).toEqual({ status: 'read' });
  });

  it.each(['trash', 'restore'] as const)(
    'posts the %s lifecycle action with caller-owned batch failures',
    async action => {
      const { api, http } = setup();
      const answer = firstValueFrom(api[action]('a1', { handleForbidden: true }));
      const request = http.expectOne(`/api/admin/contact-requests/a1/${action}`);
      expect(request.request.method).toBe('POST');
      expect(request.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
      request.flush({ id: 'a1', status: action === 'trash' ? 'trash' : 'read' });
      await expect(answer).resolves.toMatchObject({ id: 'a1' });
    },
  );

  it('deletes with the JSON content type the same-origin check asks for', async () => {
    const { api, http } = setup();
    const answer = firstValueFrom(api.remove('a1'), { defaultValue: undefined });
    const request = http.expectOne('/api/admin/contact-requests/a1');

    expect(request.request.method).toBe('DELETE');
    expect(request.request.headers.get('Content-Type')).toBe('application/json');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await expect(answer).resolves.toBeNull();
  });

  it('marks only explicitly handled batch mutations for caller-owned 403 handling', async () => {
    const { api, http } = setup();
    const spam = firstValueFrom(api.markSpam('a1', { handleForbidden: true }));
    const request = http.expectOne('/api/admin/contact-requests/a1/spam');
    expect(request.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    request.flush({ id: 'a1', status: 'spam' });
    await expect(spam).resolves.toMatchObject({ status: 'spam' });

    const done = firstValueFrom(api.setStatus('a4', 'done', { handleForbidden: true }));
    const statusRequest = http.expectOne('/api/admin/contact-requests/a4');
    expect(statusRequest.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    statusRequest.flush(null, { status: 403, statusText: 'Forbidden' });
    await expect(done).rejects.toEqual(new ApiError(403));

    const assign = firstValueFrom(api.assign('a5', 'self', { handleForbidden: true }));
    const assignRequest = http.expectOne('/api/admin/contact-requests/a5/assignment');
    expect(assignRequest.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    assignRequest.flush({ id: 'a5' });
    await assign;

    const ordinary = firstValueFrom(api.markSpam('a2'));
    const ordinaryRequest = http.expectOne('/api/admin/contact-requests/a2/spam');
    expect(ordinaryRequest.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(false);
    ordinaryRequest.flush({ id: 'a2', status: 'spam' });
    await ordinary;

    const remove = firstValueFrom(api.remove('a3', { handleForbidden: true }));
    const deleteRequest = http.expectOne('/api/admin/contact-requests/a3');
    expect(deleteRequest.request.context.get(CALLER_HANDLES_FORBIDDEN)).toBe(true);
    deleteRequest.flush(null, { status: 204, statusText: 'No Content' });
    await remove;
  });

  it('releases with POST …/release and an empty JSON object, and keeps the 409 of a request that is not spam', async () => {
    const { api, http } = setup();
    const answer = firstValueFrom(api.release('a1'));
    const request = http.expectOne('/api/admin/contact-requests/a1/release');

    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({});
    request.flush(null, { status: 409, statusText: 'Conflict' });
    await expect(answer).rejects.toEqual(new ApiError(409));
  });
});

describe('ContactRepliesApi', () => {
  it('sends exactly the client id and edited text and uses the idempotent endpoint', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(ContactRepliesApi);
    const http = TestBed.inject(HttpTestingController);
    const body = { id: '018f0000-0000-7000-8000-000000000001', message: 'Edited\n> original' };
    const answer = firstValueFrom(api.send('request/1', body));
    const request = http.expectOne('/api/admin/contact-requests/request%2F1/replies');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(body);
    request.flush({
      ...body,
      subject: 'Re: Hello',
      status: 'queued',
      createdAt: '2026-11-09T12:00:00Z',
    });
    await expect(answer).resolves.toHaveProperty('status', 'queued');
  });

  it('previews through the dedicated endpoint and pages the reply history', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(ContactRepliesApi);
    const http = TestBed.inject(HttpTestingController);
    void firstValueFrom(api.preview('req', { id: 'uuid', message: 'plain text' }));
    const preview = http.expectOne('/api/admin/contact-requests/req/reply-preview');
    expect(preview.request.body).toEqual({ id: 'uuid', message: 'plain text' });
    preview.flush({ subject: 'Re: subject', html: '<p>Preview</p>', text: 'Preview' });
    void firstValueFrom(api.list('req', 2, 20));
    const history = http.expectOne(
      candidate => candidate.url === '/api/admin/contact-requests/req/replies',
    );
    expect(history.request.params.toString()).toBe('page=2&limit=20');
    history.flush({ items: [], total: 0, page: 2, pages: 0 });
  });
});

describe('contactTopic', () => {
  const request = { subject: null, message: '  one two\nthree   four ' };

  it('names a request by its subject, else by the first eight words of its message', () => {
    expect(contactTopic({ ...request, subject: ' Roof ' })).toBe('Roof');
    expect(contactTopic({ ...request, subject: '   ' })).toBe('one two three four');
    expect(contactTopic({ ...request, message: 'a b c d e f g h i j' })).toBe('a b c d e f g h …');
  });
});

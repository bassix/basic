import { PLATFORM_ID, TransferState, makeStateKey, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { ApiError, PublicModuleState } from '@basic/api';
import { CommentsApi, type CommentPage } from '@basic/contexts/comments/api';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';

import { AccountState } from '../../../../templates/public-shell/account-state';
import { find } from '../../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';
import { CommentDraft } from '../comment-draft';

import { Comments } from './comments';

const PAGE: CommentPage = {
  state: 'open',
  count: 2,
  page: 1,
  pages: 2,
  items: [
    {
      id: 'parent',
      name: 'Anna',
      kind: 'guest',
      message: 'Public parent',
      createdAt: '2026-12-01T10:00:00Z',
      edited: false,
      replies: [
        {
          id: 'reply',
          name: 'basic',
          kind: 'team',
          message: 'Public reply',
          createdAt: '2026-12-01T11:00:00Z',
          edited: false,
          replies: [],
        },
      ],
    },
  ],
};

async function render(
  options: {
    page?: CommentPage;
    platform?: 'browser' | 'server';
    active?: boolean;
    contact?: boolean;
    ready?: boolean;
    permissions?: string[];
    customer?: boolean;
    name?: string | null;
  } = {},
) {
  const active = new BehaviorSubject(options.active ?? true);
  const ready = signal(options.ready ?? true);
  const query = new BehaviorSubject(convertToParamMap({}));
  const api = {
    list: jest.fn().mockReturnValue(of(options.page ?? PAGE)),
    token: jest
      .fn()
      .mockReturnValue(of({ ts0: 123, ts: 123, nonce: 'private-nonce', sig: 'private-signature' })),
    send: jest.fn().mockReturnValue(of({ status: 'accepted' })),
    sendCustomer: jest.fn().mockReturnValue(of({ status: 'accepted' })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: PLATFORM_ID, useValue: options.platform ?? 'browser' },
      { provide: CommentsApi, useValue: api },
      {
        provide: PublicModuleState,
        useValue: {
          publicActive: (module: string) =>
            module === 'contact' ? of(options.contact ?? true) : active,
        },
      },
      {
        provide: ActivatedRoute,
        useValue: { queryParamMap: query, snapshot: { queryParamMap: query.value } },
      },
      {
        provide: AccountState,
        useValue: {
          ready,
          customers: () => true,
          customer: () => options.customer ?? false,
          name: () => options.name ?? null,
          permissions: () => options.permissions ?? [],
        },
      },
    ],
  });
  await useLanguage();
  jest.useFakeTimers();
  const fixture = TestBed.createComponent(Comments);
  fixture.componentRef.setInput('post', 'post');
  const tick = async (ms = 0): Promise<void> => {
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(ms);
    fixture.detectChanges();
  };
  await tick();
  await tick();
  const root = fixture.nativeElement as HTMLElement;
  const draft = fixture.debugElement.injector.get(CommentDraft);
  return { fixture, root, draft, api, active, ready, query, tick };
}

describe('Comments', () => {
  afterEach(() => jest.useRealTimers());

  it('opens the customer form and reply controls in customers-only mode', async () => {
    const { root } = await render({
      page: { ...PAGE, state: 'customers' },
      customer: true,
      name: 'Anna',
    });
    expect(root.textContent).toContain('Commenting as Anna');
    expect(root.textContent).not.toContain('Sign in to write a comment.');
    expect(root.querySelectorAll('.reply-action')).toHaveLength(1);
    expect(root.querySelector('input[name="email"]')).toBeNull();
  });

  it.each(['browser', 'server'] as const)(
    'renders and requests nothing while the module is off (%s)',
    async platform => {
      const { root, api, active, tick } = await render({ platform, active: false });
      expect(root.children).toHaveLength(0);
      expect(api.list).not.toHaveBeenCalled();
      expect(api.token).not.toHaveBeenCalled();
      active.next(true);
      await tick();
      expect(root.textContent).toContain('Public parent');
      active.next(false);
      await tick();
      expect(root.children).toHaveLength(0);
    },
  );

  it('server-renders public threads and a labelled skeleton without a form, token, guest data or transfer-state draft', async () => {
    const { root, draft, api, tick } = await render({ platform: 'server' });
    draft.values.set({
      name: 'private-name-canary',
      email: 'private@example.invalid',
      message: '+49 30 12345678, Private Street 42',
      hp: 'private-hp',
    });
    await tick();
    expect(root.querySelectorAll('bx-comment article')).toHaveLength(2);
    expect(root.querySelector('bx-skeleton')).not.toBeNull();
    expect(root.querySelector('noscript')?.textContent).toContain(
      'Writing a comment needs JavaScript.',
    );
    expect(root.querySelector('form, input, textarea')).toBeNull();
    expect(api.token).not.toHaveBeenCalled();
    const channels = root.outerHTML + TestBed.inject(TransferState).toJson();
    const values = draft.values();
    for (const canary of [values.name, values.email, values.message, values.hp]) {
      expect(channels).not.toContain(canary);
      expect(channels).not.toContain(btoa(canary));
      expect(channels).not.toContain([...canary].reverse().join(''));
    }
    expect(channels).not.toContain('private-signature');
    expect(TestBed.inject(TransferState).toJson()).toContain('Public parent');
  });

  it('hydrates a deferred public snapshot without replacing its list with a skeleton or requesting it again', async () => {
    const server = await render({ platform: 'server' });
    const snapshot = TestBed.inject(TransferState).get(
      makeStateKey<CommentPage | undefined>('comments:post:en:1'),
      undefined,
    );
    expect(snapshot).toEqual(PAGE);
    server.fixture.destroy();
    TestBed.resetTestingModule();
    jest.useRealTimers();
    const browser = await render({ active: false });
    TestBed.inject(TransferState).set(
      makeStateKey<CommentPage | undefined>('comments:post:en:1'),
      snapshot,
    );
    browser.active.next(true);
    browser.fixture.detectChanges();
    expect(browser.root.textContent).toContain('Public parent');
    await browser.tick();
    expect(browser.api.list).not.toHaveBeenCalled();
    expect(TestBed.inject(TransferState).hasKey(makeStateKey('comments:post:en:1'))).toBe(false);
  });

  it('waits for account hydration, moves the same draft into a reply and restores focus on cancel', async () => {
    const { root, draft, ready, tick } = await render({ ready: false });
    expect(root.querySelector('form')).toBeNull();
    ready.set(true);
    await tick();
    draft.values.set({
      name: 'Guest',
      email: 'guest@example.invalid',
      message: 'Keep my draft',
      hp: '',
    });
    const reply = find<HTMLButtonElement>(root, '.reply-action button');
    reply.click();
    await tick();
    await tick();
    const name = find<HTMLInputElement>(root, 'input[name="name"]');
    expect(root.querySelector('.reply-form form')).not.toBeNull();
    expect(name.ownerDocument.activeElement).toBe(name);
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('Keep my draft');
    const cancel = Array.from(root.querySelectorAll('button')).find(button =>
      button.textContent?.includes('Cancel'),
    );
    expect(cancel).toBeDefined();
    cancel?.click();
    await tick();
    expect(reply.ownerDocument.activeElement).toBe(reply);
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('Keep my draft');
  });

  it.each([false, true])(
    'keeps reply actions after a customer submission and starts a fresh draft (reply: %s)',
    async replying => {
      const { root, draft, api, tick } = await render({ customer: true, name: 'Anna' });
      if (replying) {
        find<HTMLButtonElement>(root, '.reply-action button').click();
        await tick();
      }
      draft.update('message', 'A private customer comment');
      find<HTMLFormElement>(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await tick();
      expect(find<HTMLButtonElement>(root, '.reply-action button').disabled).toBe(true);
      await tick(3200);
      jest.advanceTimersToNextFrame();
      await tick();
      expect(api.sendCustomer).toHaveBeenCalledWith(
        expect.objectContaining({ parent: replying ? 'parent' : undefined }),
      );
      expect(root.querySelector('.success')).not.toBeNull();
      expect(root.querySelector('.reply-form')).toBeNull();
      expect(root.querySelectorAll('.reply-action')).toHaveLength(1);
      expect(find<HTMLButtonElement>(root, '.reply-action button').disabled).toBe(false);
      expect(draft.values().message).toBe('');
      find<HTMLButtonElement>(root, '.reply-action button').click();
      await tick();
      await tick();
      const message = find<HTMLTextAreaElement>(root, '.reply-form textarea');
      expect(message.value).toBe('');
      expect(message.ownerDocument.activeElement).toBe(message);
      expect(root.querySelector('.success')).toBeNull();
      expect(draft.outcome()).toBe('idle');
      draft.update('message', 'A second customer reply');
      find<HTMLFormElement>(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await tick();
      expect(api.sendCustomer).toHaveBeenLastCalledWith(
        expect.objectContaining({ parent: 'parent', message: 'A second customer reply' }),
      );
      await tick();
      expect(root.querySelector('.reply-form')).toBeNull();
      expect(root.querySelectorAll('.reply-action')).toHaveLength(1);
    },
  );

  it.each(['open', 'customers'] as const)(
    'renders only the staff link in the normal editor position (%s)',
    async state => {
      const { root, api } = await render({
        permissions: ['comments.moderate'],
        page: { ...PAGE, state },
      });
      const link = find<HTMLAnchorElement>(root, 'a.admin-reply');
      expect(link.parentElement?.tagName).toBe('SECTION');
      expect(link.nextElementSibling?.tagName).toBe('FOOTER');
      expect(root.querySelector('bx-guest-comment-form, .reservation, .editor-frame')).toBeNull();
      expect(root.querySelector('.reply-action')).toBeNull();
      expect(api.token).not.toHaveBeenCalled();
    },
  );

  it('keeps visitor placeholders until the account is ready, then renders the form in the same position', async () => {
    const { root, ready, tick } = await render({ ready: false });
    const editor = find<HTMLElement>(root, 'bx-guest-comment-form');
    expect(editor.querySelector('.placeholder')).not.toBeNull();
    expect(editor.querySelector('form')).toBeNull();
    ready.set(true);
    await tick();
    expect(root.querySelector('bx-guest-comment-form')).toBe(editor);
    expect(editor.querySelector('.placeholder')).toBeNull();
    expect(editor.querySelector('form')).not.toBeNull();
  });

  it('keeps list paging independent and asks for the comments query page', async () => {
    const { root, query, api, tick } = await render();
    const link = find<HTMLAnchorElement>(root, 'bx-pagination a[href*="comments=2"]');
    expect(link.getAttribute('href')).toContain('comments=2');
    query.next(convertToParamMap({ comments: '2', page: '7' }));
    await tick();
    expect(api.list).toHaveBeenLastCalledWith('post', 'en', 2);
    const heading = find<HTMLElement>(root, 'h2');
    expect(heading.ownerDocument.activeElement).toBe(heading);
  });

  it('shows an empty page with a way back when moderation shortened the list', async () => {
    const { root } = await render({ page: { ...PAGE, page: 3, pages: 2, items: [] } });
    expect(root.textContent).toContain('There are no comments on this page.');
    expect(root.querySelector('bx-error-state')).toBeNull();
    expect(find<HTMLAnchorElement>(root, 'a[href*="comments=1"]').textContent).toContain(
      'Back to the first page',
    );
  });

  it('shows closure immediately after a rejected send, retaining text even with no approved comments', async () => {
    const { root, draft, api, tick } = await render({ page: { ...PAGE, count: 0, items: [] } });
    draft.values.set({
      name: 'Reader',
      email: 'reader@example.invalid',
      message: 'Keep my draft',
      hp: '',
    });
    api.send.mockReturnValue(throwError(() => new ApiError(403)));
    api.list.mockReturnValue(new Subject<CommentPage>());
    find<HTMLFormElement>(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await tick(3200);
    expect(root.textContent).toContain('Comments on this post are closed.');
    expect(find<HTMLTextAreaElement>(root, 'textarea').value).toBe('Keep my draft');
    expect(find<HTMLButtonElement>(root, 'button[type="submit"]').disabled).toBe(true);
    expect(draft.values().message).toBe('Keep my draft');
    find<HTMLFormElement>(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it.each(['closed', 'customers'] as const)(
    'keeps the approved list but replaces the form when %s',
    async state => {
      const { root } = await render({ page: { ...PAGE, state } });
      expect(root.textContent).toContain('Public parent');
      expect(root.querySelector('form')).toBeNull();
      expect(root.textContent).toContain(
        state === 'closed' ? 'Comments on this post are closed.' : 'Sign in to write a comment.',
      );
    },
  );

  it('hides an empty closed section and offers staff the filtered admin link', async () => {
    const first = await render({ page: { ...PAGE, state: 'closed', count: 0, items: [] } });
    expect(first.root.children).toHaveLength(0);
    expect(first.root.classList.contains('visible')).toBe(false);
    TestBed.resetTestingModule();
    jest.useRealTimers();
    const staff = await render({
      permissions: ['comments.moderate'],
      page: { ...PAGE, state: 'customers' },
    });
    expect(
      find<HTMLAnchorElement>(staff.root, 'a[href^="/admin/comments"]').getAttribute('href'),
    ).toBe('/admin/comments?post=post&lang=en');
    expect(staff.root.querySelector('form')).toBeNull();
  });

  it('shows empty and load-error states and reloads only the comments', async () => {
    const { fixture, root, api, tick } = await render({
      page: { ...PAGE, count: 0, pages: 1, items: [] },
    });
    expect(root.textContent).toContain('No comments yet. Write the first one.');
    api.list.mockReturnValueOnce(throwError(() => new ApiError(503)));
    fixture.componentRef.setInput('post', 'next-post');
    await tick();
    expect(root.querySelector('bx-error-state')).not.toBeNull();
    find<HTMLButtonElement>(root, 'bx-error-state button').click();
    await tick();
    expect(root.querySelector('bx-error-state')).toBeNull();
  });

  it('recovers a paging 404 only after confirming the first page still exists', async () => {
    const { root, query, api, tick } = await render();
    api.list.mockImplementation((_post: string, _locale: string, page: number) =>
      page === 1 ? of(PAGE) : throwError(() => new ApiError(404)),
    );
    query.next(convertToParamMap({ comments: '999999' }));
    await tick();
    expect(api.list).toHaveBeenLastCalledWith('post', 'en', 1);
    expect(root.textContent).toContain('There are no comments on this page.');
    expect(root.querySelector('bx-error-state')).toBeNull();
    expect(find<HTMLAnchorElement>(root, 'a[href*="comments=1"]').textContent).toContain(
      'Back to the first page of comments',
    );
    expect(root.textContent).not.toContain('Public parent');
    api.list.mockReturnValue(throwError(() => new ApiError(404)));
    query.next(convertToParamMap({ comments: '999998' }));
    await tick();
    expect(root.querySelector('bx-error-state')).not.toBeNull();
    expect(root.textContent).not.toContain('There are no comments on this page.');
  });

  it.each(['accepted', 'spam', 'honeypot', 'duplicate', 'under minimum time'])(
    'shows only the identical receipt and no draft after a 202 (%s)',
    async verdict => {
      const { root, draft, api, tick } = await render();
      api.send.mockReturnValue(
        of({ status: 'accepted', verdict, message: 'Private submitted canary' }),
      );
      draft.values.set({
        name: 'Private reader',
        email: 'private@example.invalid',
        message: 'Private submitted canary',
        hp: '',
      });
      find<HTMLFormElement>(root, 'form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
      await tick(3200);
      jest.advanceTimersToNextFrame();
      await tick();
      expect(root.textContent).toContain('Thank you. We publish your comment after a check.');
      expect(root.textContent).not.toContain('Private submitted canary');
      expect(root.querySelector('form')).toBeNull();
      const success = find<HTMLElement>(root, '.success');
      expect(success.ownerDocument.activeElement).toBe(success);
      expect(TestBed.inject(TransferState).toJson()).not.toContain('private@example.invalid');
    },
  );

  it('focuses field errors and keeps typed text on validation and rate-limit failures', async () => {
    const { root, draft, api, tick } = await render();
    const submit = (): void => {
      find<HTMLFormElement>(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    };
    draft.values.set({ name: 'Guest', email: 'guest@example.invalid', message: 'x', hp: '' });
    submit();
    await tick();
    const message = find<HTMLTextAreaElement>(root, 'textarea');
    expect(message.ownerDocument.activeElement).toBe(message);
    expect(root.textContent).toContain('Write at least 2 characters.');
    draft.update('message', 'Preserve this private text');
    api.send.mockReturnValue(throwError(() => new ApiError(429, { retryAfter: 120 })));
    submit();
    await tick(3200);
    expect(root.querySelector('bx-rate-limit-notice')).not.toBeNull();
    expect(message.value).toBe('Preserve this private text');
    expect(draft.values().email).toBe('guest@example.invalid');
  });
});

it('omits the module-owned report link while Contact is off and keeps the public comments', async () => {
  const { root, api } = await render({ contact: false });
  expect(root.querySelector('footer a')).toBeNull();
  expect(root.textContent).toContain('Public parent');
  expect(api.list).toHaveBeenCalledTimes(1);
});

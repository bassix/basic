import { randomUUID } from 'node:crypto';

import type { AdminNavigation } from '@basic/api';
import type { MediaAsset, MediaPage, MediaUsages } from '@basic/api';
import type { APIRequestContext, BrowserContext } from '@playwright/test';

import type { AdminAccount } from '../helpers/admin';
import type { Mail } from '../helpers/smtp4dev';
export const MEDIA_PROCESSING_TIMEOUT_MS = 30_000;
export const GATE_CLEANUP_TIMEOUT_MS = 30_000;
export const GATE_REQUEST_TIMEOUT_MS = 5_000;
// Account removal can wait for the native SQLite lock (10 s); disposal gets a separate 5 s slot.
const GATE_ACCOUNT_REMOVAL_RESERVE_MS = 10_000;
const GATE_CONTEXT_DISPOSAL_RESERVE_MS = GATE_REQUEST_TIMEOUT_MS;
const GATE_CLEANUP_RESERVE_MS = GATE_ACCOUNT_REMOVAL_RESERVE_MS + GATE_CONTEXT_DISPOSAL_RESERVE_MS;

export type GateCleanup = ((cleanup: () => void | Promise<void>) => void) & {
  deadline?: () => number;
};

/** Test-scoped LIFO ownership ledger; attempt independent cleanup even after a refusal. */
export function gateCleanupLedger(): {
  defer: GateCleanup;
  run: () => Promise<void>;
} {
  const pending: (() => void | Promise<void>)[] = [];
  let deadline = 0;
  return {
    defer: Object.assign(
      (cleanup: () => void | Promise<void>): void => {
        pending.push(cleanup);
      },
      { deadline: () => deadline },
    ),
    run: async () => {
      deadline = performance.now() + GATE_CLEANUP_TIMEOUT_MS;
      const errors: unknown[] = [];
      while (pending.length) {
        try {
          await pending.pop()?.();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, 'Gate teardown failed');
    },
  };
}

/** Defer owned cleanup to the fixture when supplied; otherwise preserve both errors inline. */
export async function withGateFinalizer(
  work: () => Promise<void>,
  finalize: () => void | Promise<void>,
  defer?: GateCleanup,
): Promise<void> {
  if (defer) {
    defer(finalize);
    await work();
    return;
  }
  let failed = false;
  let original: unknown;
  try {
    await work();
  } catch (error) {
    failed = true;
    original = error;
  }
  try {
    await finalize();
  } catch (error) {
    if (failed)
      throw new AggregateError([original, error], 'Gate journey and finalization failed', {
        cause: original,
      });
    throw error;
  }
  if (failed) throw original;
}

type GateRole = 'ROLE_ADMIN' | 'ROLE_CONTACT';

interface GateAccountStore {
  create: (email: string) => string;
  assign: (email: string, role: GateRole) => void;
  read: (email: string) => { status: unknown; profiles: unknown }[];
  remove: (email: string) => void;
}

/** Own one synthetic account; never select a seeded/default user or retain console credentials. */
export async function withGateAccount(
  role: GateRole,
  store: GateAccountStore,
  work: (account: AdminAccount) => Promise<void>,
  defer?: GateCleanup,
): Promise<void> {
  if (!['ROLE_ADMIN', 'ROLE_CONTACT'].includes(role)) throw new Error('Unsupported Gate role');
  const email = `gate-${randomUUID()}@example.org`;
  await withGateFinalizer(
    async () => {
      const password = store.create(email).trim().split('\n').at(-1) ?? '';
      if (!password || /\s/.test(password)) throw new Error('Missing generated Gate password');
      store.assign(email, role);
      const rows = store.read(email);
      if (
        rows.length !== 1 ||
        rows[0]?.status !== 'active' ||
        rows[0]?.profiles !== JSON.stringify([role])
      ) {
        throw new Error('Gate account does not have exactly the requested active role');
      }
      await work({ email, password });
    },
    () => store.remove(email),
    defer,
  );
}

/** Newsletter erasure owns its administrator, session and API context, even on transport failure. */
export async function withGateNewsletterCleanup(
  options: {
    api: string;
    deadline: () => number;
    context: () => Promise<APIRequestContext>;
    accounts: GateAccountStore;
    sessions: { remove: (id: string) => void; exists: (id: string) => boolean };
  },
  work: (context: APIRequestContext, timeout: () => number) => Promise<void>,
): Promise<void> {
  // Data work also reserves one request slot for logout before account removal and disposal.
  const timeout = (reserve: number): number => {
    const remaining = options.deadline() - performance.now() - reserve;
    if (remaining <= 0) throw new Error('Gate newsletter cleanup deadline exceeded');
    return Math.min(GATE_REQUEST_TIMEOUT_MS, remaining);
  };
  try {
    const context = await options.context();
    await withGateFinalizer(
      () =>
        withGateAccount('ROLE_ADMIN', options.accounts, account =>
          withGateFinalizer(
            async () => {
              const token = await context.get(options.api + '/api/forms/token?form=login', {
                timeout: timeout(GATE_CLEANUP_RESERVE_MS + GATE_REQUEST_TIMEOUT_MS),
              });
              if (token.status() !== 200) throw new Error('Gate cleanup login token failed');
              const fields = (await token.json()) as Record<string, unknown>;
              const login = await context.post(options.api + '/api/login', {
                timeout: timeout(GATE_CLEANUP_RESERVE_MS + GATE_REQUEST_TIMEOUT_MS),
                data: {
                  ...fields,
                  hp: '',
                  email: account.email,
                  password: account.password,
                },
              });
              if (login.status() !== 200) throw new Error('Gate cleanup login failed');
              await work(context, () => timeout(GATE_CLEANUP_RESERVE_MS + GATE_REQUEST_TIMEOUT_MS));
            },
            async () => {
              // Fresh, private context: only these exact in-memory cookies can own a session row.
              const state = await context.storageState();
              const sessions = new Set(
                state.cookies
                  .filter(
                    cookie =>
                      ['bx_session', '__Host-bx_session'].includes(cookie.name) &&
                      cookie.domain === new URL(options.api).hostname &&
                      cookie.path === '/',
                  )
                  .map(cookie => cookie.value),
              );
              await withGateFinalizer(
                async () => {
                  const logout = await context.post(options.api + '/api/logout', {
                    timeout: timeout(GATE_CLEANUP_RESERVE_MS),
                  });
                  if (logout.status() !== 204) throw new Error('Gate cleanup logout failed');
                },
                () => {
                  for (const id of sessions) {
                    if (options.sessions.exists(id)) options.sessions.remove(id);
                    if (options.sessions.exists(id))
                      throw new Error('Gate cleanup session removal failed');
                  }
                },
              );
            },
          ),
        ),
      () => context.dispose(),
    );
  } catch {
    // Playwright request errors carry cookies in their call logs. Drop the entire error graph.
    throw new Error('Gate newsletter cleanup failed (details redacted)');
  }
}

/** Restore only the owned setting, including failures during navigation or either UI save. */
export async function withTermsRestore(
  store: { read: () => unknown; write: (value: number) => void },
  work: () => Promise<void>,
  defer?: GateCleanup,
): Promise<void> {
  const previous = store.read();
  if (previous !== 0 && previous !== 1) throw new Error('Missing Gate terms setting');
  await withGateFinalizer(work, () => store.write(previous), defer);
}

/** Exact case-owned labels only; remove children first, including a partially completed editor journey. */
export async function withGateEntries(
  labels: readonly string[],
  store: {
    read: () => Promise<AdminNavigation>;
    remove: (id: string, state: AdminNavigation) => Promise<void>;
    removeContent?: (id: string) => Promise<void>;
  },
  work: () => Promise<void>,
  defer?: GateCleanup,
): Promise<void> {
  if (
    !labels.length ||
    labels.some(label => !label.trim()) ||
    new Set(labels).size !== labels.length
  )
    throw new Error('Invalid Gate entry labels');
  const contentByEntry = new Map<string, string>();
  const read = async (): Promise<AdminNavigation> => {
    const state = await store.read();
    // Keep the DTO types: Array.isArray narrows readonly arrays to any[] locally.
    const items = state?.items;
    const pages = state?.pages;
    if (!Array.isArray(state?.items) || !Array.isArray(state?.pages))
      throw new Error('Missing Gate entry state');
    if (store.removeContent) {
      for (const entry of items.filter(entry => labels.includes(entry.labels.en ?? ''))) {
        const contentId = pages?.find(page => page.ownerId === entry.id)?.contentId;
        if (!contentId) continue;
        const previous = contentByEntry.get(entry.id);
        if (previous && previous !== contentId) throw new Error('Gate content ownership changed');
        contentByEntry.set(entry.id, contentId);
      }
    }
    return state;
  };
  const before = await read();
  if (before.items.some(entry => labels.includes(entry.labels.en ?? '')))
    throw new Error('Gate entry label already exists; refusing ownership');
  const cleanup = async (): Promise<void> => {
    for (const label of [...labels].reverse()) {
      const current = await read();
      const entries = current.items.filter(entry => entry.labels.en === label);
      if (entries.length > 1) throw new Error('Ambiguous Gate entry ownership');
      const entry = entries[0];
      if (!entry) continue;
      const placed = current.pages?.find(page => page.ownerId === entry.id);
      if (
        current.items.some(child => child.parentId === entry.id) ||
        (placed && current.pages?.some(page => page.members.includes(placed.id)))
      )
        throw new Error('Gate entry has dependent records; refusing cleanup');
      await store.remove(entry.id, current);
    }
    for (const contentId of new Set(contentByEntry.values())) {
      const current = await read();
      if (current.pages?.some(page => page.contentId === contentId))
        throw new Error('Gate content still has placements');
      await store.removeContent?.(contentId);
    }
  };
  await withGateFinalizer(work, cleanup, defer);
}

/** Browser events only: APIRequestContext probes must never enter this request ledger. */
export function gateBrowserAudit(
  allowed: Readonly<Record<string, number>>,
  browser: Pick<BrowserContext, 'on'>,
): {
  requests: string[];
  forbidRequests: (prefix: string) => void;
  response: (url: string, status: number) => void;
  console: (message: string, url: string) => void;
  problem: (kind: string) => void;
  verify: () => void;
} {
  const problems: string[] = [];
  const requests: string[] = [];
  const forbidden: string[] = [];
  const path = (url: string): string => new URL(url, 'http://localhost').pathname;
  const accepted = (url: string, status: number): boolean => allowed[path(url)] === status;
  browser.on('requestfailed', request => {
    if (request.failure()?.errorText !== 'net::ERR_ABORTED')
      problems.push(`Failed browser request ${path(request.url())}`);
  });
  browser.on('request', request => {
    const requested = path(request.url());
    requests.push(requested);
    if (forbidden.some(prefix => requested.startsWith(prefix)))
      problems.push('Forbidden browser request');
  });
  return {
    requests,
    forbidRequests: prefix => {
      forbidden.push(prefix);
    },
    response: (url, status) => {
      if (status >= 400 && !accepted(url, status)) problems.push(`Unexpected HTTP ${status}`);
    },
    console: (message, url) => {
      const status =
        /^Failed to load resource: the server responded with a status of (\d{3})\b/.exec(
          message,
        )?.[1];
      if (!status || !accepted(url, Number(status)))
        problems.push('Unexpected browser console error');
    },
    problem: kind => {
      problems.push(kind);
    },
    verify: () => {
      if (problems.length) throw new Error(`Gate browser failures: ${problems.join(', ')}`);
    },
  };
}

interface DeliverySnapshot {
  intents: { id: string; status: string }[];
  mails: Mail[];
}

interface PollClock {
  now: () => number;
  pause: (milliseconds: number) => Promise<void>;
}

/** Poll case-owned evidence only. Accepted is terminal: no negative-mail sleep or extra worker. */
export async function waitForContactDelivery(
  read: () => Promise<DeliverySnapshot>,
  timeout = 10_000,
  clock: PollClock = {
    now: () => performance.now(),
    pause: milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  },
): Promise<Mail> {
  const deadline = clock.now() + timeout;
  while (clock.now() < deadline) {
    const { intents, mails } = await read();
    if (clock.now() >= deadline) break;
    if (intents.length > 1 || mails.length > 1) {
      throw new Error('Contact delivery has duplicate or unexpected intents/messages');
    }
    const intent = intents[0];
    const mail = mails[0];
    if (intent && !['queued', 'sending', 'accepted'].includes(intent.status)) {
      throw new Error('Contact delivery reached an unsuccessful terminal state');
    }
    if (intent?.status === 'accepted' && mail?.headers['x-basic-intent'] === intent.id) {
      return mail;
    }
    await clock.pause(Math.min(200, Math.max(0, deadline - clock.now())));
  }
  throw new Error('Contact delivery deadline exceeded before terminal intent and SMTP evidence');
}

interface OwnedMediaPublication {
  assetId?: string;
  filename?: string;
  contentId?: string;
}

/** Evidence only: never turn a queued/failed conversion or another asset into a successful selection. */
export function requireGateMedia(
  asset: MediaAsset,
  id: string,
  release: MediaAsset['releaseState'],
): void {
  if (asset.id !== id) throw new Error('Gate media ID mismatch');
  if (asset.status !== 'ready') throw new Error('Gate media is not ready');
  if (asset.releaseState !== release) throw new Error('Gate media release state mismatch');
}

/** Remove the owned reference graph through its APIs, including partially saved or failed publication. */
export async function withGateMediaPublication(
  client: Pick<APIRequestContext, 'get' | 'post' | 'delete'>,
  origin: string,
  mutationOrigin: string,
  label: string,
  work: (owned: OwnedMediaPublication) => Promise<void>,
  clock: PollClock = {
    now: () => performance.now(),
    pause: milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  },
  defer?: GateCleanup,
): Promise<void> {
  const owned: OwnedMediaPublication = {};
  const headers = {
    Origin: mutationOrigin,
    'Content-Type': 'application/json',
  };
  const api = origin + '/api/admin/';
  const status = (actual: number, expected: number): void => {
    if (actual !== expected) throw new Error(`Gate media cleanup HTTP ${actual}`);
  };
  const cleanup = async (): Promise<void> => {
    const deadline = Math.min(
      clock.now() + MEDIA_PROCESSING_TIMEOUT_MS,
      (defer?.deadline?.() ?? clock.now() + GATE_CLEANUP_TIMEOUT_MS) - GATE_CLEANUP_RESERVE_MS,
    );
    const requestTimeout = (): number => {
      const remaining = deadline - clock.now();
      if (remaining <= 0) throw new Error('Gate media cleanup processing deadline exceeded');
      return Math.min(GATE_REQUEST_TIMEOUT_MS, remaining);
    };
    // A failed placement cleanup must leave its content/asset intact rather than sever foreign references.
    // Check that no appearance remains before removing content.
    if (owned.contentId) {
      const response = await client.get(api + 'pages', {
        timeout: requestTimeout(),
      });
      status(response.status(), 200);
      const state = (await response.json()) as AdminNavigation;
      if (state.pages?.some(item => item.contentId === owned.contentId))
        throw new Error('Gate media content still has placements');
      status(
        (
          await client.delete(api + 'blog/posts/' + owned.contentId, {
            headers,
            timeout: requestTimeout(),
          })
        ).status(),
        204,
      );
    }
    if (!owned.assetId && owned.filename) {
      const matches: MediaAsset[] = [];
      for (let page = 1; ; page++) {
        const response = await client.get(api + 'media', {
          timeout: requestTimeout(),
          params: { q: owned.filename, scope: 'all', page: String(page) },
        });
        status(response.status(), 200);
        const result = (await response.json()) as MediaPage;
        const items = result.items;
        if (!Array.isArray(result.items) || !Number.isSafeInteger(result.pages))
          throw new Error('Missing Gate media search state');
        matches.push(...items.filter(asset => asset.filename === owned.filename));
        if (page >= result.pages) break;
      }
      if (matches.length > 1) throw new Error('Ambiguous Gate media filename ownership');
      owned.assetId = matches[0]?.id;
    }
    if (owned.assetId) {
      const path = api + 'media/' + owned.assetId;
      const readAsset = async (): Promise<MediaAsset> => {
        const response = await client.get(path, {
          timeout: requestTimeout(),
        });
        status(response.status(), 200);
        const asset = (await response.json()) as MediaAsset;
        if (asset.id !== owned.assetId) throw new Error('Gate media cleanup ID mismatch');
        return asset;
      };
      let asset = await readAsset();
      while (asset.status === 'processing') {
        if (clock.now() >= deadline)
          throw new Error('Gate media cleanup processing deadline exceeded');
        await clock.pause(Math.min(200, deadline - clock.now()));
        asset = await readAsset();
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        const usageResponse = await client.get(path + '/usages', {
          timeout: requestTimeout(),
        });
        status(usageResponse.status(), 200);
        const usages = (await usageResponse.json()) as MediaUsages;
        if (usages.items.length) throw new Error('Gate media still has references');
        if (!asset.trashed) {
          const trashed = await client.post(path + '/trash', {
            headers,
            timeout: requestTimeout(),
            data: { version: asset.version },
          });
          status(trashed.status(), 200);
          asset = await readAsset();
        }
        const response = await client.delete(path, {
          headers,
          timeout: requestTimeout(),
          params: {
            version: String(asset.version),
          },
        });
        if (response.status() === 409 && attempt === 0) {
          asset = await readAsset();
          if (asset.status === 'processing')
            throw new Error('Gate media resumed processing during cleanup');
          continue;
        }
        status(response.status(), 204);
        break;
      }
    }
  };
  await withGateFinalizer(
    async () => {
      await withGateEntries(
        [label],
        {
          read: async () => {
            const response = await client.get(api + 'pages', {
              timeout: GATE_REQUEST_TIMEOUT_MS,
            });
            status(response.status(), 200);
            const state = (await response.json()) as AdminNavigation;
            const entry = state.items.find(item => item.labels.en === label);
            const contentId = state.pages?.find(item => item.ownerId === entry?.id)?.contentId;
            if (contentId) {
              if (owned.contentId && owned.contentId !== contentId)
                throw new Error('Gate media content ownership changed');
              owned.contentId = contentId;
            }
            return state;
          },
          remove: async (id, state) => {
            const response = await client.delete(api + 'pages/' + id, {
              headers,
              timeout: GATE_REQUEST_TIMEOUT_MS,
              params: {
                revision: String(state.revision),
                routesRevision: state.routesRevision ?? '',
                confirm: 'true',
                confirmPaths: 'true',
                confirmMembershipRemoval: 'true',
              },
            });
            status(response.status(), 204);
          },
        },
        () => work(owned),
        defer,
      );
    },
    cleanup,
    defer,
  );
}

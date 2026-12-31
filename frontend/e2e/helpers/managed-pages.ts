import {
  type AdminNavigation,
  type AdminNavigationEntry,
  type ManagedPage,
  type MediaAsset,
} from '@basic/api';
import {
  type APIRequestContext,
  type APIResponse,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';

import { LANGUAGE_NAMES, type Locale } from '../../libs/core/i18n/src/locales';

import { adminText } from './admin-text';
import { waitForHydration } from './browser';
import { type ImageRevision } from './creation-journal';
import { API, REAL_ADMIN, SITE_ORIGIN } from './real-admin';
import { ENABLED_LOCALES, FIRST_LOCALE } from './site-languages';

/**
 * Opens the tab of the language a journey writes in, the first language of the site. An editor opens in it by itself
 * (issue 3053); the journey says so all the same, because an address or a click can have chosen another one.
 */
export async function openLanguageTab(editor: Page | Locator): Promise<void> {
  if (ENABLED_LOCALES.length < 2) return;
  const tab = editor.getByRole('tab', { name: LANGUAGE_NAMES[FIRST_LOCALE], exact: true });
  await expect(tab).toBeVisible();
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** From the Content list: "New", then the type dialog (a Page or a post), which opens the editor in FIRST_LOCALE. */
export async function createContent(page: Page, kind: 'page' | 'post'): Promise<void> {
  // the one in the head of the page: an empty list offers the same button once more
  await page
    .locator('.new-content')
    .getByRole('button', { name: adminText('admin.pages.area.new'), exact: true })
    .click();
  await page
    .getByRole('dialog', { name: adminText('admin.pages.area.chooseType'), exact: true })
    .getByRole('button', {
      name:
        kind === 'page'
          ? adminText('admin.pages.area.createPage')
          : adminText('admin.pages.area.createPost'),
    })
    .click();
  await openLanguageTab(page);
}

const adminHeaders = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };

export const state = async (client: APIRequestContext): Promise<AdminNavigation> =>
  (await client.get(API + '/api/admin/pages')).json() as Promise<AdminNavigation>;

/** A published Page with a body below an entry, made through the API, so a journey can focus on its check. */
export async function publishedPage(
  client: APIRequestContext,
  title: string,
  parentId: string | null,
  body = 'Body text of ' + title,
  recordCreated?: (ownerId: string, contentId: string | null) => void,
  checkedSlugs?: () => { page: string; content: string },
): Promise<string> {
  const current = await state(client);
  const slugs = checkedSlugs?.();
  const created = await client.post(API + '/api/admin/pages', {
    headers: adminHeaders,
    data: {
      revision: current.revision,
      routesRevision: current.routesRevision,
      kind: 'page',
      labels: { [FIRST_LOCALE]: title },
      parentId,
      visible: true,
      newTab: false,
      page: {
        slugs: { [FIRST_LOCALE]: { slug: slugs?.page ?? '', automatic: !slugs } },
        contentMode: 'new',
      },
      content: {
        kind: 'page',
        status: 'draft',
        publishedAt: null,
        teaserMediaId: null,
        translations: [
          {
            locale: FIRST_LOCALE,
            title,
            slug: slugs?.content ?? 'content-' + Math.random().toString(36).slice(2),
            excerpt: 'Teaser of ' + title,
            bodyMarkdown: body,
            seoTitle: null,
            metaDescription: null,
            noindex: false,
            nofollow: false,
          },
        ],
      },
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  const next = (await created.json()) as AdminNavigation;
  const contentId = next.pages?.find(row => row.ownerId === next.selectedId)?.contentId;
  // Publication can fail after creation. Give cleanup the receipt first (issue 2055).
  if (next.selectedId) recordCreated?.(next.selectedId, contentId ?? null);
  if (!contentId) throw new Error('The Page has no content.');
  const published = await client.post(API + `/api/admin/blog/posts/${contentId}/publish`, {
    headers: adminHeaders,
    data: {},
  });
  expect(published.status(), await published.text()).toBe(200);
  return next.selectedId ?? '';
}
export async function group(
  client: APIRequestContext,
  name: string,
  address: Record<string, unknown> = {},
): Promise<string> {
  const current = await state(client);
  const created = await client.post(API + '/api/admin/pages', {
    headers: adminHeaders,
    data: {
      revision: current.revision,
      routesRevision: current.routesRevision,
      kind: 'group',
      labels: { [FIRST_LOCALE]: name },
      visible: true,
      newTab: false,
      address,
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  return ((await created.json()) as AdminNavigation).selectedId ?? '';
}

export interface OwnedContentPlacement {
  page: ManagedPage;
  owner: AdminNavigationEntry;
  memberships: { id: string; members: readonly string[] }[];
  withdrawnListing?: ManagedPage;
  /** The navigation root of the placement; the main menu when it is left out. */
  root?: string;
  removed: boolean;
}

function memberships(
  state: AdminNavigation,
  id: string,
): { id: string; members: readonly string[] }[] {
  return (state.pages ?? [])
    .filter(row => row.members.includes(id))
    .map(row => ({ id: row.id, members: row.members }));
}

type Structure = Pick<AdminNavigation, 'items' | 'pages'>;
const MAIN_ROOT = 'nav:main';

/** Hidden by itself or by an entry above it. */
function hiddenEntry(items: AdminNavigation['items'], id: string | null): boolean {
  if (id === null) return false;
  const entry = items.find(row => row.id === id);
  return !entry?.visible || hiddenEntry(items, entry.parentId);
}

/**
 * The listing that takes a new post of this site. A project names and moves it, and it need not be a Blog: this is the
 * order of the backend (PostPlacement::listings), and the first one is what the editor offers. Published listings that
 * visitors see come first, then hidden ones, then withdrawn ones. Within each of these a Blog comes before another
 * listing, and the structure decides the rest, one navigation root after the other.
 */
export function blogListing(...roots: readonly Structure[]): ManagedPage {
  const ranked = roots.flatMap(({ items, pages = [] }) =>
    items.flatMap(({ id }) =>
      pages
        .filter(row => row.kind === 'listing' && row.ownerId === id)
        .map(row => ({
          row,
          rank:
            (!row.published ? 4 : hiddenEntry(items, id) ? 2 : 0) +
            (row.listing === 'blog' ? 0 : 1),
        })),
    ),
  );
  // A stable sort keeps the order of the structure within a rank.
  const [first] = ranked.sort((a, b) => a.rank - b.rank);
  if (!first) throw new Error('The site has no listing for a post.');
  return first.row;
}

/** The structure below every navigation root, in the order of the site, each with the key of its root. */
async function structures(
  page: Pick<Page, 'request'>,
  origin: string,
): Promise<(AdminNavigation & { root: string })[]> {
  const catalog = await page.request.get(origin + '/api/admin/navigation/roots');
  expect(catalog.status()).toBe(200);
  const { items } = (await catalog.json()) as { items: { key: string }[] };
  const found: (AdminNavigation & { root: string })[] = [];
  for (const { key } of items) {
    found.push({ ...(await readStructure(page, origin, key)), root: key });
  }
  return found;
}

async function readStructure(
  page: Pick<Page, 'request'>,
  origin: string,
  root: string,
): Promise<AdminNavigation> {
  const response = await page.request.get(origin + '/api/admin/pages', { params: { root } });
  expect(response.status()).toBe(200);
  return (await response.json()) as AdminNavigation;
}

/**
 * The listing that visitors find in the header: published and visible in the main menu, whatever another menu holds.
 * Undefined when the header shows none.
 */
export async function headerListing(
  page: Pick<Page, 'request'>,
  origin = new URL(REAL_ADMIN).origin,
): Promise<ManagedPage | undefined> {
  const { items, pages = [] } = await readStructure(page, origin, MAIN_ROOT);
  const shown = pages.filter(
    row => row.kind === 'listing' && row.published && !hiddenEntry(items, row.ownerId),
  );
  return shown.length === 0 ? undefined : blogListing({ items, pages: shown });
}

/** The listing that takes a new post, or the named one, with the key of the root it stands below. */
export async function postListing(
  page: Pick<Page, 'request'>,
  origin = new URL(REAL_ADMIN).origin,
  id?: string,
): Promise<{ listing: ManagedPage; root: string }> {
  const found = await structures(page, origin);
  const listing = id
    ? found.flatMap(({ pages = [] }) => pages).find(row => row.id === id)
    : blogListing(...found);
  const root = found.find(({ items }) => items.some(row => row.id === listing?.ownerId))?.root;
  if (!listing || !root) throw new Error('The listing of this journey is missing.');
  return { listing, root };
}

/** The public address of that listing in a language, read from the running site, for example `/de/werkstatt`. */
export async function blogAddress(
  page: Pick<Page, 'request'>,
  locale: Locale = FIRST_LOCALE,
  origin = new URL(REAL_ADMIN).origin,
): Promise<string> {
  const path = (await postListing(page, origin)).listing.paths[locale];
  if (!path) throw new Error(`The listing for posts has no address in ${locale}.`);
  return `/${locale}/${path}`;
}

/** Fail at the public route, before waiting for a card that cannot appear on a 404 page. */
export async function openBlogListing(page: Page, address: string): Promise<void> {
  expect((await page.goto(address))?.status(), address).toBe(200);
  await waitForHydration(page);
}

/** Check before touching even the owned placement. The server repeats the check under its write fence. */
export async function checkPost(
  page: Pick<Page, 'request'>,
  id: string,
  version: number,
  placement?: string,
  origin = new URL(REAL_ADMIN).origin,
): Promise<void> {
  const response = await page.request.get(origin + '/api/admin/blog/posts/' + id);
  if (response.status() === 404) return;
  expect(response.status()).toBe(200);
  const post = (await response.json()) as { version: number; trashed: boolean };
  if (post.version !== version || post.trashed)
    throw new Error('Owned post changed; refusing fixture cleanup.');
  await checkPlacements(page, origin, id, placement);
}

async function checkPlacements(
  page: Pick<Page, 'request'>,
  origin: string,
  id: string,
  placement?: string,
): Promise<void> {
  for (const { pages = [] } of await structures(page, origin)) {
    if (pages.some(row => row.contentId === id && row.id !== placement))
      throw new Error('Owned post has another placement.');
  }
}

/** Removes a post of a journey for good, with the page its publication placed. A post that is gone already is fine. */
export async function removePost(
  page: Pick<Page, 'request'>,
  id: string,
  origin = new URL(REAL_ADMIN).origin,
  expected?: number,
): Promise<void> {
  const url = origin + '/api/admin/blog/posts/' + id;
  const response = await page.request.get(url);
  if (response.status() === 404) return;
  expect(response.status(), await response.text()).toBe(200);
  const post = (await response.json()) as { version: number; trashed: boolean };
  if (expected !== undefined) {
    if (post.version !== expected || post.trashed)
      throw new Error('Owned post changed; refusing fixture cleanup.');
    await checkPlacements(page, origin, id);
  }
  if (!post.trashed) {
    const trash = await page.request.post(url + '/trash', {
      headers: adminHeaders,
      data: { version: post.version, ...(expected === undefined ? {} : { requireUnplaced: true }) },
    });
    expect(trash.status(), await trash.text()).toBe(200);
  }
  const removed = await page.request.delete(url, {
    headers: adminHeaders,
    params: expected === undefined ? {} : { unplacedVersion: String(expected + 1) },
  });
  expect(removed.status(), await removed.text()).toBe(204);
}

/**
 * Removes a picture of a journey for good, once the post that shows it is gone. The library recognises the bytes of a
 * file also in the trash and refuses them a second time, so a picture that stays makes the next run fail with 409.
 */
export async function removeMedia(
  page: Pick<Page, 'request'>,
  id: string,
  expected?: ImageRevision,
  retry?: (request: () => Promise<APIResponse>) => Promise<APIResponse>,
  origin = new URL(REAL_ADMIN).origin,
): Promise<void> {
  const send = retry ?? ((request: () => Promise<APIResponse>): Promise<APIResponse> => request());
  const headers = expected ? { ...adminHeaders, Origin: origin } : adminHeaders;
  const url = origin + '/api/admin/media/' + id;
  const initial = await send(() => page.request.get(url));
  if (!retry && initial.status() === 404) return;
  expect(initial.status(), await initial.text()).toBe(200);
  let asset = (await initial.json()) as MediaAsset;
  if (
    expected &&
    (asset.version !== expected.version ||
      asset.trashed !== expected.trashed ||
      asset.folderId !== expected.folderId ||
      asset.releaseRevision !== expected.releaseRevision)
  )
    throw new Error('Owned image changed; refusing fixture cleanup.');
  const preview = await send(() => page.request.get(url + '/usages'));
  expect(preview.status(), await preview.text()).toBe(200);
  const { items, revision: usageRevision } = (await preview.json()) as {
    items: unknown[];
    revision: string;
  };
  expect(items).toEqual([]);
  // Leave confirmation off so the server checks hidden and newly added usages at both writes.
  if (!asset.trashed) {
    const trash = await send(() =>
      page.request.post(url + '/trash', {
        headers,
        data: { version: asset.version, confirm: false, usageRevision },
      }),
    );
    expect(trash.status(), await trash.text()).toBe(200);
    const retained = await send(() => page.request.get(url));
    expect(retained.status(), await retained.text()).toBe(200);
    const next = (await retained.json()) as MediaAsset;
    if (!next.trashed || next.version !== asset.version + 1)
      throw new Error('Owned image changed after trash; refusing fixture cleanup.');
    asset = next;
  }
  const removed = await send(() =>
    page.request.delete(url, {
      headers,
      params: { version: String(asset.version), confirm: 'false', usageRevision },
    }),
  );
  expect(removed.status(), await removed.text()).toBe(204);
}

async function updateListing(
  page: Pick<Page, 'request'>,
  origin: string,
  root: string,
  state: AdminNavigation,
  current: ManagedPage,
  members: readonly string[],
  published: boolean,
): Promise<AdminNavigation> {
  const owner = state.items.find(row => row.id === current.ownerId);
  if (!owner) throw new Error('The listing owner is missing.');
  const update = await page.request.put(origin + '/api/admin/pages/' + current.ownerId, {
    headers: adminHeaders,
    params: { root },
    data: {
      revision: state.revision,
      routesRevision: state.routesRevision,
      kind: 'listing',
      labels: current.labels,
      parentId: owner.parentId,
      visible: owner.visible,
      newTab: owner.newTab,
      page: {
        id: current.id,
        version: current.version,
        slugs: current.slugs,
        members,
        includeSubListings: current.includeSubListings,
        listing: current.listing,
        published,
      },
    },
  });
  expect(update.status(), await update.text()).toBe(200);
  const updated = (await update.json()) as AdminNavigation;
  expect(updated.revision).toBe(state.revision + 1);
  expect(updated.pages?.find(row => row.id === current.id)).toMatchObject({ members, published });
  return updated;
}

/**
 * Shows the listing for posts for one journey when it is withdrawn and empty, and returns the way back: a project can
 * hide the seeded Blog without having one of its own, and a post has no address there. Only the disposable native stack
 * may do this.
 */
export async function showBlog(
  page: Pick<Page, 'request'>,
  origin = new URL(REAL_ADMIN).origin,
): Promise<() => Promise<void>> {
  const { listing, root } = await postListing(page, origin);
  if (listing.published) return () => Promise.resolve();
  expect(process.env['E2E_NATIVE_MAIL']).toBe('1');
  expect(listing.members).toEqual([]);
  const before = await readStructure(page, origin, root);
  await updateListing(page, origin, root, before, listing, [], true);
  return async () => {
    const state = await readStructure(page, origin, root);
    const current = state.pages?.find(row => row.id === listing.id);
    if (!current) throw new Error('The temporary public listing is missing.');
    // The post of the journey is gone by now; anything else in the listing belongs to somebody else.
    expect(current).toEqual({ ...listing, version: current.version, published: true });
    await updateListing(page, origin, root, state, current, [], false);
  };
}

/** Media/content journeys retain their real editor; an explicit placement opts that content into the listing. */
export async function placeBlogContent(
  page: Pick<Page, 'request'>,
  contentId: string,
  slug: string,
  title: string,
  origin = new URL(REAL_ADMIN).origin,
  recordPublicPlacement?: (owned: OwnedContentPlacement) => void,
  into?: string,
): Promise<OwnedContentPlacement> {
  const { listing, root } = await postListing(page, origin, into);
  let state = await readStructure(page, origin, root);
  const createRevision = state.revision;
  // Only the disposable native stack may expose a withdrawn listing with no other members to reveal.
  const publish = !!recordPublicPlacement && !listing.published;
  if (publish) {
    expect(process.env['E2E_NATIVE_MAIL']).toBe('1');
    expect(listing.members).toEqual([]);
  }
  const created = await page.request.post(origin + '/api/admin/pages', {
    headers: adminHeaders,
    params: { root },
    data: {
      revision: state.revision,
      routesRevision: state.routesRevision,
      kind: 'page',
      labels: { [FIRST_LOCALE]: title },
      parentId: listing.ownerId,
      visible: false,
      newTab: false,
      page: {
        slugs: { [FIRST_LOCALE]: { slug, automatic: false } },
        members: [],
        listing: 'blog',
        published: false,
        contentMode: 'existing',
        contentId,
      },
    },
  });
  expect(created.status(), await created.text()).toBe(200);
  state = (await created.json()) as AdminNavigation;
  expect(state.revision).toBe(createRevision + 1);
  const placed = state.pages?.find(row => row.ownerId === state.selectedId);
  const current = state.pages?.find(row => row.id === listing.id);
  if (!placed || current?.kind !== 'listing') {
    throw new Error('The explicit content placement or its listing is missing.');
  }
  const members = [placed.id, ...current.members];
  const owner = state.items.find(row => row.id === placed.ownerId);
  if (!owner) throw new Error('The placement owner is missing.');
  if (publish) expect(current).toEqual({ ...listing, version: current.version });
  const owned: OwnedContentPlacement = {
    withdrawnListing: publish ? listing : undefined,
    page: placed,
    owner,
    memberships: [{ id: current.id, members }],
    root,
    removed: false,
  };
  // Persist the receipt before the PUT, whose response can be lost to a test timeout.
  recordPublicPlacement?.(owned);
  const updated = await updateListing(
    page,
    origin,
    root,
    state,
    current,
    members,
    publish || current.published,
  );
  const placedOwner = updated.items.find(row => row.id === placed.ownerId);
  const placedPage = updated.pages?.find(row => row.id === placed.id);
  if (!placedOwner || !placedPage) throw new Error('The created placement receipt is missing.');
  expect(placedPage).toEqual(placed);
  expect(placedOwner).toEqual(owner);
  expect(memberships(updated, placed.id)).toEqual(owned.memberships);
  return owned;
}

/** Three public posts with one private-to-this-journey topic, placed through the same managed listing API. */
export async function taggedBlogPosts(
  page: Pick<Page, 'request'>,
  suffix: string,
): Promise<{
  name: string;
  slug: string;
  emptyListing: string;
  placements: OwnedContentPlacement[];
}> {
  const origin = new URL(REAL_ADMIN).origin;
  const name = `SEO ${suffix} `.padEnd(100, 'x');
  const slug = `seo-${suffix}`;
  const tag = await page.request.post(origin + '/api/admin/blog/tags', {
    headers: adminHeaders,
    data: { translations: [{ locale: FIRST_LOCALE, name, slug }] },
  });
  expect(tag.status(), await tag.text()).toBe(201);
  const { id: tagId } = (await tag.json()) as { id: string };
  const placements: OwnedContentPlacement[] = [];
  const emptyListing = `/${FIRST_LOCALE}/topic-news-` + suffix;
  try {
    // Chosen before this journey adds a listing of its own, which must stay empty.
    const { listing } = await postListing(page, origin);
    const before = await readStructure(page, origin, MAIN_ROOT);
    const createdListing = await page.request.post(origin + '/api/admin/pages', {
      headers: adminHeaders,
      data: {
        revision: before.revision,
        routesRevision: before.routesRevision,
        kind: 'listing',
        labels: { [FIRST_LOCALE]: 'Topic News ' + suffix },
        visible: false,
        newTab: false,
        page: {
          slugs: { [FIRST_LOCALE]: { slug: 'topic-news-' + suffix, automatic: false } },
          members: [],
          listing: 'news',
          published: true,
        },
      },
    });
    expect(createdListing.status(), await createdListing.text()).toBe(200);
    const after = (await createdListing.json()) as AdminNavigation;
    const emptyPage = after.pages?.find(row => row.ownerId === after.selectedId);
    const emptyOwner = after.items.find(row => row.id === after.selectedId);
    if (!emptyPage || !emptyOwner) throw new Error('The empty topic listing is missing.');
    placements.push({ page: emptyPage, owner: emptyOwner, memberships: [], removed: false });
    for (let index = 1; index <= 3; index++) {
      const title = `Topic journey ${suffix} ${index}`;
      const postSlug = `topic-journey-${suffix}-${index}`;
      const created = await page.request.post(origin + '/api/admin/blog/posts', {
        headers: adminHeaders,
        data: {
          kind: 'post',
          status: 'draft',
          publishedAt: null,
          teaserMediaId: null,
          tagIds: [tagId],
          translations: [
            {
              locale: FIRST_LOCALE,
              title,
              slug: postSlug,
              excerpt: 'A tagged editorial story.',
              bodyMarkdown: '## A useful story\n\nThis post belongs to the topic journey.',
              seoTitle: null,
              metaDescription: null,
              noindex: false,
              nofollow: false,
            },
          ],
        },
      });
      expect(created.status(), await created.text()).toBe(201);
      const { id } = (await created.json()) as { id: string };
      placements.push(
        await placeBlogContent(page, id, postSlug, title, origin, undefined, listing.id),
      );
      const published = await page.request.post(origin + `/api/admin/blog/posts/${id}/publish`, {
        headers: adminHeaders,
        data: {},
      });
      expect(published.status(), await published.text()).toBe(200);
    }
    return { name, slug, emptyListing, placements };
  } catch (error) {
    await removePlacedPosts(page, placements);
    throw error;
  }
}

/** Removes what `taggedBlogPosts` placed, the last placement first, with the posts themselves. */
export async function removePlacedPosts(
  page: Pick<Page, 'request'>,
  placements: readonly OwnedContentPlacement[],
): Promise<void> {
  for (const owned of [...placements].reverse()) {
    await removeContentPlacements(page, owned);
    if (owned.page.contentId) await removePost(page, owned.page.contentId);
  }
}

/** Remove only the recorded placement; its content and the referenced media stay (`removePost` takes the content). */
export async function removeContentPlacements(
  page: Pick<Page, 'request'>,
  owned: OwnedContentPlacement & { postVersion?: number },
  beforeDelete?: () => Promise<void>,
  origin = new URL(REAL_ADMIN).origin,
  recovering = false,
): Promise<void> {
  if (owned.removed) return;
  const root = owned.root ?? MAIN_ROOT;
  let state = await readStructure(page, origin, root);
  const current = state.pages?.find(row => row.id === owned.page.id);
  const owner = state.items.find(row => row.id === owned.owner.id);
  const actual = memberships(state, owned.page.id);
  const unattached = recovering && actual.length === 0;
  if (unattached && !current && !owner) {
    if (owned.withdrawnListing) {
      const original = owned.withdrawnListing;
      const listing = state.pages?.find(row => row.id === original.id);
      expect(listing).toEqual({ ...original, version: listing?.version });
    }
    return;
  }
  if (
    JSON.stringify(current) !== JSON.stringify(owned.page) ||
    JSON.stringify(owner) !== JSON.stringify(owned.owner) ||
    (!unattached && JSON.stringify(actual) !== JSON.stringify(owned.memberships)) ||
    state.items.some(row => row.parentId === owned.owner.id)
  ) {
    throw new Error('Owned placement changed; refusing fixture cleanup.');
  }
  if (owned.withdrawnListing) {
    const original = owned.withdrawnListing;
    const listing = state.pages?.find(row => row.id === original.id);
    if (!listing) throw new Error('The temporary public listing is missing.');
    // Nested placements may have advanced the version, but must already be removed.
    expect(listing).toEqual({
      ...original,
      version: listing.version,
      members: unattached ? [] : [owned.page.id],
      published: recovering ? listing.published : true,
    });
    if (listing.published !== original.published) {
      state = await updateListing(
        page,
        origin,
        root,
        state,
        listing,
        listing.members,
        original.published,
      );
    }
  }
  await beforeDelete?.();
  const guarded = owned.postVersion !== undefined;
  if (guarded && !owned.page.contentId) throw new Error('Missing placement content ID.');
  const path = guarded
    ? `/api/admin/content/${owned.page.contentId}/placements/`
    : '/api/admin/pages/';
  const digest = state.routesRevision ?? '';
  const removed = await page.request.delete(origin + path + owned.owner.id, {
    headers: adminHeaders,
    params: {
      root,
      revision: String(state.revision),
      routesRevision: guarded ? `${owned.postVersion}:${digest}` : digest,
      confirm: 'true',
      confirmPaths: 'true',
      confirmMembershipRemoval: 'true',
    },
  });
  expect(removed.status(), await removed.text()).toBe(204);
  owned.removed = true;
}

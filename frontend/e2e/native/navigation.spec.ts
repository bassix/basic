import { type APIResponse, expect, type Response } from '@playwright/test';

import {
  type AdminNavigation,
  type AdminNavigationEntry,
  type ManagedPage,
} from '../../libs/core/contexts/content/api/navigation';
import { gotoHydrated, test } from '../helpers/browser';
import { headerLinks } from '../helpers/header-link';
import { headerListing } from '../helpers/managed-pages';
import { skipInProject } from '../helpers/modules';
import { resetLimits, sql } from '../helpers/native';
import {
  createAdmin,
  navigateIn,
  REAL_ADMIN,
  RUN,
  SITE_ORIGIN,
  signIn,
} from '../helpers/real-admin';
import { ENABLED_LOCALES, FIRST_LOCALE } from '../helpers/site-languages';

// Existing real keyboard/menu and drag workflow now operates on the single Pages structure.
test('manage localized Header placements, drag and duplicate destinations through Pages', async ({
  page,
}) => {
  test.skip(
    FIRST_LOCALE !== 'en' || !ENABLED_LOCALES.includes('de'),
    'Edits the German menu independently of its English source.',
  );
  test.setTimeout(90_000);
  page.setDefaultTimeout(15_000);
  resetLimits();
  const account = createAdmin('navigation');
  const origin = new URL(REAL_ADMIN).origin;
  const api = (suffix = ''): string => `${origin}/api/admin/pages${suffix}`;
  const headers = { Origin: SITE_ORIGIN, 'Content-Type': 'application/json' };
  const snapshot = async (): Promise<AdminNavigation> => {
    const response = await page.request.get(api());
    expect(response.status()).toBe(200);
    return response.json() as Promise<AdminNavigation>;
  };
  let original: AdminNavigationEntry | undefined,
    originalPage: ManagedPage | undefined,
    createdId: string | undefined;
  let originalNext: string | null = null;
  let germanSlug = '';
  let expected: AdminNavigation | undefined;
  type Tokens = Pick<AdminNavigation, 'revision' | 'routesRevision'>;
  const accept = async (
    response: APIResponse | Response,
    tokens: Tokens,
    adopt = true,
  ): Promise<AdminNavigation> => {
    if (!expected) throw new Error('The expected fixture forest is missing.');
    expect(tokens.revision).toBe(expected.revision);
    expect(tokens.routesRevision).toBe(expected.routesRevision);
    expect(response.status(), await response.text()).toBe(200);
    const next = (await response.json()) as AdminNavigation;
    // Every root mutation advances this revision, including metadata-only saves and moves.
    expect(next.revision).toBe(expected.revision + 1);
    if (adopt) expected = next;
    return next;
  };
  const recorded = async (response: Response): Promise<void> => {
    await accept(response, response.request().postDataJSON() as Tokens);
  };
  const guarded = async (): Promise<AdminNavigation> => {
    const current = await snapshot();
    if (!expected) throw new Error('Fixture forest changed; refusing captured restoration.');
    if (
      current.revision !== expected.revision ||
      current.routesRevision !== expected.routesRevision ||
      JSON.stringify(current.items) !== JSON.stringify(expected.items) ||
      JSON.stringify(current.pages) !== JSON.stringify(expected.pages)
    ) {
      throw new Error('Fixture forest changed; refusing captured restoration.');
    }
    return current;
  };
  const restoreFields = async (beforeWrite?: () => Promise<void>, status = 200): Promise<void> => {
    if (!original || !originalPage) throw new Error('The original fixture listing is missing.');
    const state = await guarded();
    const current = state.pages?.find(row => row.id === originalPage?.id);
    if (!current) throw new Error('The expected fixture listing is missing.');
    const body = {
      revision: state.revision,
      routesRevision: state.routesRevision,
      confirmPaths: true,
      kind: 'listing',
      labels: original.labels,
      parentId: original.parentId,
      visible: original.visible,
      newTab: original.newTab,
      page: {
        id: current.id,
        version: current.version,
        slugs: originalPage.slugs,
        members: current.members,
        listing: current.listing,
        published: current.published,
      },
    };
    await beforeWrite?.();
    const response = await page.request.put(api('/' + original.id), { headers, data: body });
    expect(response.status(), await response.text()).toBe(status);
    if (status === 200) await accept(response, body);
  };
  const restoreOrder = async (beforeWrite?: () => Promise<void>, status = 200): Promise<void> => {
    if (!original) throw new Error('The original fixture owner is missing.');
    const state = await guarded();
    const body = {
      revision: state.revision,
      routesRevision: state.routesRevision,
      confirmPaths: true,
      parentId: original.parentId,
      beforeId: originalNext,
    };
    await beforeWrite?.();
    const response = await page.request.post(api('/' + original.id + '/move'), {
      headers,
      data: body,
    });
    expect(response.status(), await response.text()).toBe(status);
    if (status === 200) await accept(response, body);
  };
  const rejectConcurrent = async (structural: boolean, afterRead: boolean): Promise<void> => {
    let changed: AdminNavigation | undefined;
    const write = async (): Promise<void> => {
      if (!expected || !originalPage || !original)
        throw new Error('Missing controlled writer snapshot.');
      const target = expected.pages?.find(row => row.id === originalPage?.id);
      const owner = expected.items.find(row => row.id === original?.id);
      if (!target || !owner) throw new Error('Missing controlled writer target.');
      const tokens = { revision: expected.revision, routesRevision: expected.routesRevision };
      if (structural) {
        const first = expected.items.find(
          row => row.parentId === owner.parentId && row.id !== owner.id,
        );
        const response = await page.request.post(api('/' + owner.id + '/move'), {
          headers,
          data: {
            ...tokens,
            confirmPaths: true,
            parentId: owner.parentId,
            beforeId: owner.sortOrder === 0 ? null : (first?.id ?? null),
          },
        });
        changed = await accept(response, tokens, false);
        expect(changed.pages?.find(row => row.id === target.id)?.version).toBe(target.version);
        expect(changed.items).not.toEqual(expected.items);
      } else {
        const response = await page.request.put(api('/' + owner.id), {
          headers,
          data: {
            ...tokens,
            confirmPaths: true,
            kind: 'listing',
            labels: { ...owner.labels, de: 'Concurrent navigation edit' },
            parentId: owner.parentId,
            visible: !owner.visible,
            newTab: owner.newTab,
            page: {
              id: target.id,
              version: target.version,
              slugs: { ...target.slugs, de: { slug: germanSlug, automatic: false } },
              members: target.members,
              listing: target.listing,
              published: target.published,
            },
          },
        });
        changed = await accept(response, tokens, false);
      }
    };
    const restore = structural ? restoreOrder : restoreFields;
    if (afterRead) await restore(write, 409);
    else {
      await write();
      await expect(restore()).rejects.toThrow('Fixture forest changed');
    }
    if (!changed) throw new Error('The controlled writer did not finish.');
    const current = await snapshot();
    expect(current.items).toEqual(changed.items);
    expect(current.pages).toEqual(changed.pages);
    expect(current.revision).toBe(changed.revision);
    expect(current.routesRevision).toBe(changed.routesRevision);
    // Only this deliberately injected writer's revision-checked response becomes our new owned state.
    expected = changed;
  };
  try {
    await signIn(page, account);
    const listing = await headerListing(page);
    if (!listing) {
      skipInProject(test.info(), 'Renames the listing for posts in the header; there is none.');
      return;
    }
    await navigateIn(page, 'Content', 'Structure');
    const editor = page.locator('bx-admin-navigation');
    const entry = editor.locator(`[data-navigation-id="${listing.ownerId}"]`);
    await expect(entry).toBeVisible();
    // A move passes the entries that the editor lists. One in the trash has no row there.
    const siblings = async (): Promise<string[]> => {
      const { items } = await snapshot();
      const parentId = items.find(row => row.id === listing.ownerId)?.parentId;
      const listed = await editor
        .locator('.entry-row')
        .evaluateAll(rows => rows.map(row => (row as HTMLElement).dataset['navigationId']));
      return items.flatMap(({ id, parentId: parent }) =>
        parent === parentId && listed.includes(id) ? [id] : [],
      );
    };
    if ((await siblings()).length < 2) {
      skipInProject(test.info(), 'Moves the listing past another entry of its menu; it has none.');
      return;
    }
    let state = await snapshot();
    expected = state;
    originalPage = listing;
    original = state.items.find(row => row.id === listing.ownerId);
    germanSlug = originalPage.slugs.de?.slug ?? '';
    if (!original || !germanSlug) throw new Error('The Blog listing of the site is incomplete.');
    const germanBlog = '/de/' + originalPage.paths.de;
    const blogEntry = original;
    originalNext =
      state.items.find(
        row => row.parentId === blogEntry.parentId && row.sortOrder > blogEntry.sortOrder,
      )?.id ?? null;
    const blog = editor.locator('.entry-row').filter({
      has: page.getByRole('heading', { name: blogEntry.labels.en ?? 'Blog', exact: true }),
    });
    await blog.getByRole('button', { name: /Actions for/ }).click();
    await blog.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    await editor.getByRole('tab', { name: 'Deutsch', exact: true }).click();
    await expect(editor.getByRole('tab', { name: 'Deutsch', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await editor.locator('summary').filter({ hasText: 'Name and URL' }).click();
    const slug = editor
      .getByRole('tabpanel', { name: 'Deutsch', exact: true })
      .getByLabel('Slug', { exact: true });
    await expect(slug).toHaveValue(germanSlug);
    // A real edit opts out of automatic naming even when the final value matches the seeded slug.
    await slug.fill(germanSlug + '-custom');
    await slug.fill(germanSlug);
    await expect(editor.locator('.entry-form')).toContainText('Custom URL; renaming keeps it');
    await editor
      .getByRole('tabpanel', { name: 'Deutsch', exact: true })
      .getByLabel('Label', { exact: true })
      .fill('News');
    const renamed = page.waitForResponse(
      response =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === '/api/admin/pages/' + blogEntry.id,
    );
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await recorded(await renamed);
    await expect(editor.getByRole('status')).toHaveText('Pages saved.');
    expect((await snapshot()).items.find(row => row.id === blogEntry.id)?.labels).toEqual({
      ...blogEntry.labels,
      de: 'News',
    });
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page
      .locator('.page-header')
      .getByRole('button', { name: 'Add entry', exact: true })
      .click();
    await editor.getByLabel('Page type', { exact: true }).selectOption('link');
    await editor.getByLabel('Label', { exact: true }).fill(`Nav topic ${RUN}`);
    await editor.getByLabel('Parent entry', { exact: true }).selectOption(blogEntry.id);
    await editor.getByLabel('Target type', { exact: true }).selectOption('page');
    await editor.getByLabel('Destination', { exact: true }).selectOption('contact');
    await expect(editor.getByLabel('Slug', { exact: true })).toHaveCount(0);
    const added = page.waitForResponse(
      response =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/admin/pages',
    );
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await recorded(await added);
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    if (!expected) throw new Error('Missing created fixture state.');
    state = expected;
    createdId = state.items.find(row => row.labels.en === `Nav topic ${RUN}`)?.id;
    if (!createdId) throw new Error('The Link placement is missing.');
    const child = editor
      .locator('.entry-row')
      .filter({ has: page.getByRole('heading', { name: `Nav topic ${RUN}`, exact: true }) });
    await child.getByRole('button', { name: /Actions for/ }).click();
    await child.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    await editor.locator('summary').filter({ hasText: 'Position in the structure' }).click();
    await editor.getByLabel('Parent entry', { exact: true }).selectOption('');
    const reparented = page.waitForResponse(
      response =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname === '/api/admin/pages/' + createdId,
    );
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await recorded(await reparented);
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    const handle = child.locator('bx-drag-handle button');
    await handle.scrollIntoViewIfNeeded();
    const start = await handle.boundingBox();
    if (!start) throw new Error('Missing drag handle');
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2 + 8, start.y + start.height / 2 + 8, {
      steps: 5,
    });
    await blog.scrollIntoViewIfNeeded();
    const target = await blog.boundingBox();
    if (!target) throw new Error('Missing parent drop target');
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 25 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    const moved = page.waitForResponse(
      response =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === `/api/admin/pages/${createdId}/move`,
    );
    await page.mouse.up();
    await recorded(await moved);
    await expect
      .poll(async () => (await snapshot()).items.find(row => row.id === createdId)?.parentId)
      .toBe(blogEntry.id);
    await page.reload();
    await expect(editor.locator(`[data-navigation-id="${createdId}"]`)).toBeVisible();
    const persisted = (await snapshot()).items;
    expect(persisted).toEqual(expected?.items);
    expect(persisted.find(row => row.id === createdId)?.parentId).toBe(blogEntry.id);
    // A project puts its listing where it likes: the move leads one place up among the siblings, the first goes down.
    const place = async (): Promise<number> => (await siblings()).indexOf(blogEntry.id);
    const placeBefore = await place();
    const up = placeBefore > 0;
    const actions = blog.getByRole('button', { name: /Actions for/ });
    await actions.focus();
    await actions.press('ArrowDown');
    await expect(blog.getByRole('menuitem', { name: 'Edit', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(actions).toBeFocused();
    await actions.press('ArrowDown');
    await expect(blog.getByRole('menuitem', { name: 'Edit', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(
      blog.getByRole('menuitem', { name: up ? 'Move up' : 'Move down', exact: true }),
    ).toBeFocused();
    const promoted = page.waitForResponse(
      response =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/admin/pages/' + blogEntry.id + '/move',
    );
    await page.keyboard.press('Enter');
    await recorded(await promoted);
    await expect.poll(place).toBe(up ? placeBefore - 1 : 1);
    await expect(actions).toBeFocused();
    await gotoHydrated(page, '/de');
    const header = page.getByRole('banner');
    await expect(header).toBeVisible();
    // Chevron names and the wide/mobile copies belong to the starter header layout.
    if (await page.locator('bx-public-shell > bx-public-header').count()) {
      // the chevron beside a linked parent is named by its action, not by the link (issue 1101): find it by its German name inside the row
      const newsChevron = header
        .locator('bx-navigation.wide ul.items > li')
        .filter({ has: page.getByRole('link', { name: 'News', exact: true }) })
        .first()
        .getByRole('button', { name: 'Untermenü öffnen', exact: true });

      await expect(header.getByRole('link', { name: 'News', exact: true })).toHaveAttribute(
        'href',
        germanBlog,
      );
      await newsChevron.click();
      await header.getByRole('link', { name: `Nav topic ${RUN}`, exact: true }).click();
      await expect(page).toHaveURL(/\/de\/kontakt$/);
      await newsChevron.click();
      await expect(
        header.getByRole('link', { name: `Nav topic ${RUN}`, exact: true }),
      ).toHaveAttribute('aria-current', 'page');
      // Desktop and the closed mobile dialog render the same forest independently.
      await expect(header.locator('bx-navigation.wide [aria-current="page"]')).toHaveCount(1);
      // The ordinary entry stays unmarked. A button in its place marks the page it leads to, whatever the menu marks.
      const contact = header
        .locator('bx-navigation.wide')
        .getByRole('link', { name: 'Kontakt', exact: true });
      if ((await contact.count()) > 0) {
        await expect(contact).not.toHaveAttribute('aria-current', 'page');
      } else {
        const { button } = headerLinks(page, '/de/kontakt');
        await expect(button).toHaveAttribute('aria-current', 'page');
      }
    }
    await test.step('refuse changed metadata before cleanup', () => rejectConcurrent(false, false));
    await test.step('refuse changed sibling order without a Page version change', () =>
      rejectConcurrent(true, false));
    await test.step('retain a metadata edit between checked read and PUT with409', () =>
      rejectConcurrent(false, true));
    await test.step('retain a structural edit between checked read and move with409', () =>
      rejectConcurrent(true, true));
  } finally {
    if (original && originalPage && expected) {
      const state = await guarded();
      if (createdId) {
        const removed = await page.request.delete(api(`/${createdId}`), {
          headers,
          params: {
            revision: String(state.revision),
            routesRevision: state.routesRevision ?? '',
            confirm: 'true',
            confirmPaths: 'true',
            confirmMembershipRemoval: 'true',
          },
        });
        expect(removed.status()).toBe(204);
        const next = await snapshot();
        expect(next.revision).toBe(state.revision + 1);
        expect(next.items).toEqual(state.items.filter(row => row.id !== createdId));
        expect(next.pages).toEqual(state.pages);
        expected = next;
      }
      await restoreFields();
      await restoreOrder();
    }
    sql('DELETE FROM app_user WHERE email = ?', account.email);
  }
});

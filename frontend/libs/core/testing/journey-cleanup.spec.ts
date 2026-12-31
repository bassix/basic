import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { type APIResponse } from '@playwright/test';

import { unwatched } from '../../../e2e/helpers/browser';
import { CreationJournal } from '../../../e2e/helpers/creation-journal';
import { ownsSite, verifyTarget, withSiteSnapshot } from '../../../e2e/helpers/site-snapshot';

jest.mock('@playwright/test', () => ({
  test: {
    extend(fixtures: object) {
      return { ...this, ...fixtures };
    },
  },
}));

describe('site snapshot fixture', () => {
  const original = process.env;
  type Fixture = (args: object, use: () => Promise<void>, info: object) => Promise<void>;
  const [run] = (unwatched as unknown as { siteSnapshot: [Fixture] }).siteSnapshot;
  const info = (
    name: string,
    file: string,
  ): { project: object; file: string; annotations: object[] } => ({
    project: { name, use: { baseURL: 'http://localhost:10252' } },
    file,
    annotations: [],
  });

  afterEach(() => {
    process.env = original;
  });

  it.each([
    ['admin', 'pages.spec.ts'],
    ['admin', 'navigation.spec.ts'],
    ['content-v4', 'content-v4.spec.ts'],
  ])('runs local %s %s once with a cleanup notice', async (name, file) => {
    process.env = { E2E_NATIVE_MAIL: '1' };
    const use = jest.fn(() => Promise.resolve());
    const local = info(name, file);
    await run({}, use, local);
    expect(use).toHaveBeenCalledTimes(1);
    expect(local.annotations).toEqual([
      { type: 'cleanup', description: 'No site snapshot used. Only journey cleanup runs.' },
    ]);
  });

  it.each([{ CI: 'true' }, { E2E_SNAPSHOT_DB: '' }])('keeps the serial guard for %j', async env => {
    process.env = env;
    const use = jest.fn(() => Promise.resolve());
    await expect(run({}, use, info('admin', 'pages.spec.ts'))).rejects.toThrow(
      'serial native project',
    );
    expect(use).not.toHaveBeenCalled();
  });
});

describe('serial native journey restoration', () => {
  it('excludes shared evidence and parallel layout workers', () => {
    expect(ownsSite('admin', 'pages.spec.ts', false)).toBe(true);
    expect(ownsSite('admin', 'navigation.spec.ts', false)).toBe(true);
    expect(ownsSite('content-v4', 'content-v4.spec.ts', false)).toBe(true);
    expect(ownsSite('admin', 'pages.spec.ts', true)).toBe(false);
    expect(ownsSite('layout-admin', 'pages.spec.ts', false)).toBe(false);
  });

  it('refuses an unreserved file, separate endpoints and overlapping restorers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'site-'));
    const path = join(dir, 'basic.sqlite');
    const original = process.env;
    try {
      writeFileSync(path, '', { mode: 0o600 });
      const { dev, ino } = statSync(path, { bigint: true });
      const env = { CI: 'true', E2E_NATIVE_MAIL: '1', E2E_SNAPSHOT_DB: `${dev}:${ino}` };
      const run = jest.fn(() => Promise.resolve());
      await expect(withSiteSnapshot(new DatabaseSync(path), run)).rejects.toThrow('Wrong snapshot');
      expect(run).not.toHaveBeenCalled();
      for (const key of [
        'CI',
        'E2E_NATIVE_MAIL',
        'UX_EVIDENCE_DIR',
        'E2E_SNAPSHOT_DB',
        'E2E_BASE_URL',
        'E2E_ADMIN_URL',
        'E2E_API_URL',
        'ADMIN_E2E_PORT',
      ])
        expect(() => verifyTarget(path, { ...env, [key]: 'other' })).toThrow('isolated');
      process.env = env;
      await withSiteSnapshot(
        new DatabaseSync(path),
        async () => {
          await expect(withSiteSnapshot(new DatabaseSync(path), run, path)).rejects.toThrow(
            'EEXIST',
          );
          expect(run).not.toHaveBeenCalled();
        },
        path,
      );
      await withSiteSnapshot(new DatabaseSync(path), run, path);
      expect(run).toHaveBeenCalledTimes(1);

      const db = new DatabaseSync(path);
      db.exec("CREATE TABLE settings(value); INSERT INTO settings VALUES ('original')");
      await expect(
        withSiteSnapshot(
          db,
          () => {
            process.env['E2E_SNAPSHOT_DB'] = 'revoked';
            const writer = new DatabaseSync(path);
            try {
              writer.exec("UPDATE settings SET value = 'independent'");
            } finally {
              writer.close();
            }
            return Promise.resolve();
          },
          path,
        ),
      ).rejects.toThrow('isolated');
      const read = new DatabaseSync(path);
      try {
        expect(read.prepare('SELECT value FROM settings').get()).toEqual({ value: 'independent' });
      } finally {
        read.close();
      }
    } finally {
      process.env = original;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const writes = [
    "UPDATE navigation_entry SET label = 'Retained fixture settings', visible = 0",
    'UPDATE tree_key SET revision = 2',
    "UPDATE settings SET home = 'new'",
    'DELETE FROM page_content',
    "UPDATE content SET title = 'changed'",
    "INSERT INTO page VALUES ('new')",
    "INSERT INTO content VALUES ('second', 'new')",
    "INSERT INTO page_content VALUES ('new', 'second')",
    "DELETE FROM page WHERE id = 'old'",
  ];

  it.each(writes.map((_, index) => index + 1))('restores a timeout after write %i', async stop => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE navigation_entry(label, visible);
      INSERT INTO navigation_entry VALUES ('Blog', 1);
      CREATE TABLE tree_key(revision);
      INSERT INTO tree_key VALUES (1);
      CREATE TABLE settings(home);
      INSERT INTO settings VALUES ('old');
      CREATE TABLE page(id PRIMARY KEY);
      INSERT INTO page VALUES ('old');
      CREATE TABLE content(id PRIMARY KEY, title);
      INSERT INTO content VALUES ('first', 'original');
      CREATE TABLE page_content(page REFERENCES page(id), item REFERENCES content(id));
      INSERT INTO page_content VALUES ('old', 'first');
      CREATE TABLE app_session(id);
    `);
    const rows = (): unknown[] =>
      ['navigation_entry', 'tree_key', 'settings', 'page', 'content', 'page_content'].map(table =>
        db.prepare('SELECT * FROM ' + table).all(),
      );
    const before = rows();
    const close = jest.spyOn(db, 'close').mockImplementation(() => undefined);
    try {
      await expect(
        withSiteSnapshot(db, () => {
          db.exec("INSERT INTO app_session VALUES ('another')");
          for (const write of writes.slice(0, stop)) db.exec(write);
          return Promise.reject(new Error('timeout'));
        }),
      ).rejects.toThrow('timeout');
      expect(rows()).toEqual(before);
      expect(db.prepare('SELECT id FROM app_session').get()).toEqual({ id: 'another' });
    } finally {
      close.mockRestore();
      db.close();
    }
  });
});

describe('shared evidence cleanup', () => {
  const origin = 'https://admin.example.org';
  const reply = (path: string, status: number, id: string): APIResponse =>
    ({
      url: () => path,
      status: () => status,
      json: () => Promise.resolve({ id, version: 1 }),
    }) as APIResponse;

  it('waits for the last create and preserves a similarly named foreign record and duplicate', async () => {
    const journal = new CreationJournal(origin);
    const own = '12345678-1234-4234-8234-123456789012';
    const foreign = '12345678-1234-4234-8234-123456789013';
    const rows = new Map([
      [own, 'Journey 390'],
      [foreign, 'Journey 390 copy'],
    ]);
    const url = origin + '/api/admin/media-folders';
    await journal.create(Promise.resolve(reply(url, 409, foreign)));
    await journal.create(
      Promise.resolve(reply('https://other.example.org/api/admin/media-folders', 201, foreign)),
    );
    await journal.create(Promise.resolve(reply(url + '/search', 201, foreign)));
    const upload = journal.create(Promise.resolve(reply(url, 201, own)));
    const remove = (id: string): Promise<void> => {
      rows.delete(id);
      return Promise.resolve();
    };
    await journal.remove({ post: remove, image: remove, folder: remove });
    await upload;
    expect([...rows]).toEqual([[foreign, 'Journey 390 copy']]);
    await expect(journal.create(Promise.resolve(reply(url, 201, '../other')))).rejects.toThrow(
      'ID',
    );
  });

  it('accepts only uploads from the public picker and hands saved posts to placement cleanup once', async () => {
    const site = 'https://site.example.org';
    const journal = new CreationJournal(origin, site);
    const id = '12345678-1234-4234-8234-123456789012';
    await journal.create(Promise.resolve(reply(site + '/api/admin/media', 202, id)));
    journal.requireOwned('image', id);
    await journal.create(Promise.resolve(reply(site + '/api/admin/blog/posts', 201, id)));
    expect(() => journal.handoffPost(id)).toThrow('Unconfirmed');
    await journal.create(Promise.resolve(reply(origin + '/api/admin/blog/posts', 201, id)));
    journal.handoffPost(id);
    expect(() => journal.handoffPost(id)).toThrow('Unconfirmed');
  });

  it('advances a post receipt only on the next confirmed publication revision', async () => {
    const journal = new CreationJournal(origin);
    const id = '12345678-1234-4234-8234-123456789012';
    const posts = origin + '/api/admin/blog/posts';
    await journal.create(Promise.resolve(reply(posts, 201, id)));
    journal.handoffPost(id);
    const publish = (version: number): Promise<APIResponse> =>
      journal.create(
        Promise.resolve({
          ...reply(posts + '/' + id + '/publish', 200, id),
          json: () => Promise.resolve({ id, version }),
        } as APIResponse),
      );
    await publish(2);
    await expect(publish(4)).rejects.toThrow('revision');
    expect(journal.postVersion(id)).toBe(2);
  });

  it('keeps the upload revision when another writer released the selected image first', async () => {
    const journal = new CreationJournal(origin);
    const id = '12345678-1234-4234-8234-123456789012';
    const post = '12345678-1234-4234-8234-123456789013';
    const posts = origin + '/api/admin/blog/posts';
    await journal.create(Promise.resolve(reply(origin + '/api/admin/media', 202, id)));
    await journal.create(Promise.resolve(reply(posts, 201, post)));
    await journal.create(
      Promise.resolve({
        ...reply(posts + '/' + post + '/publish', 200, post),
        json: () => Promise.resolve({ id: post, version: 2, releasedMediaIds: [] }),
      } as APIResponse),
      { releaseMedia: [{ id, version: 1 }] },
    );
    expect(journal.postVersion(post)).toBe(2);
    expect(journal.imageRevision(id).version).toBe(1);
  });

  it('follows only contiguous image writes, including bulk moves, publication and folder trash', async () => {
    const journal = new CreationJournal(origin);
    const id = '12345678-1234-4234-8234-123456789012';
    const folderId = '12345678-1234-4234-8234-123456789013';
    const media = origin + '/api/admin/media';
    const posts = origin + '/api/admin/blog/posts';
    const write = (
      url: string,
      result: object,
      body: Parameters<CreationJournal['create']>[1],
      status = 200,
    ): Promise<APIResponse> =>
      journal.create(
        Promise.resolve({
          ...reply(url, status, id),
          json: () => Promise.resolve(result),
        } as APIResponse),
        body,
      );
    await expect(write(media, { id, version: 2 }, {}, 202)).rejects.toThrow('initial image');
    expect(() => journal.imageRevision(id)).toThrow('Missing image');
    await write(media, { id, version: 1, releaseRevision: 0 }, {}, 202);
    await write(media + '/' + id, { id, version: 2, releaseRevision: 0 }, { version: 1 });
    await write(media + '/' + id, { id, version: 4 }, { version: 3 });
    await write(
      media + '/bulk-move',
      { results: [{ id, status: 'unchanged', item: { id, version: 3 } }] },
      { items: [{ id, version: 2 }] },
    );
    expect(journal.imageRevision(id).version).toBe(2);
    await journal.create(Promise.resolve(reply(posts, 201, id)));
    await write(
      posts + '/' + id + '/publish',
      { id, version: 2, releasedMediaIds: [id] },
      { releaseMedia: [{ id, version: 2 }] },
    );
    expect(journal.imageRevision(id)).toMatchObject({ version: 3, releaseRevision: 1 });
    await journal.create(Promise.resolve(reply(media + '-folders', 201, folderId)));
    await write(
      media + '/bulk-move',
      { results: [{ id, status: 'ok', item: { id, version: 4, folderId, releaseRevision: 1 } }] },
      { items: [{ id, version: 3 }] },
    );
    await write(media + '-folders/' + folderId + '?recursive=true', {}, {});
    expect(journal.imageRevision(id)).toMatchObject({
      version: 5,
      folderId: null,
      trashed: true,
      releaseRevision: 2,
    });
  });

  it('tries images and child folders even after a failed post removal', async () => {
    const journal = new CreationJournal(origin);
    const removed: string[] = [];
    const create = (path: string, n: number): Promise<APIResponse> =>
      journal.create(
        Promise.resolve(
          reply(
            origin + '/api/admin/' + path,
            path === 'media' ? 202 : 201,
            '12345678-1234-4234-8234-12345678901' + n,
          ),
        ),
      );
    await create('media-folders', 1);
    await create('media-folders', 2);
    await create('media', 3);
    await create('blog/posts', 4);
    const remove = (id: string): Promise<void> => {
      removed.push(id.slice(-1));
      return id.endsWith('4') ? Promise.reject(new Error('conflict')) : Promise.resolve();
    };
    await expect(journal.remove({ post: remove, image: remove, folder: remove })).rejects.toThrow(
      'journey records',
    );
    expect(removed).toEqual(['4', '3', '2', '1']);
  });
});

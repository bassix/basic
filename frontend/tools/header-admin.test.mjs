import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, it } from 'node:test';

import { headerSlugs, removeHeaderFixture, withHeaderAdmin } from '../e2e/helpers/header-admin.ts';

beforeEach(t => {
  const previous = process.env.DOCKER_LIST_ROOT;
  delete process.env.DOCKER_LIST_ROOT;
  t.after(() => {
    if (previous === undefined) delete process.env.DOCKER_LIST_ROOT;
    else process.env.DOCKER_LIST_ROOT = previous;
  });
});

it('removes the header administrator if the console fails after saving it', async () => {
  const accounts = new Set();
  await assert.rejects(
    withHeaderAdmin(
      'header@example.org',
      email => {
        accounts.add(email);
        throw new Error('private console output');
      },
      () => assert.fail('Unexpected login'),
      email => {
        assert.equal(accounts.delete(email), true);
        return Promise.resolve();
      },
    ),
    { message: 'Header administrator creation failed.' },
  );
  assert.equal(accounts.size, 0);
});

it('rejects a console root override before creation or deletion', async () => {
  process.env.DOCKER_LIST_ROOT = 'other-root';
  const unexpected = () => assert.fail('Unexpected account operation');
  await assert.rejects(withHeaderAdmin('header@example.org', unexpected, unexpected, unexpected), {
    message: 'Header administrator requires the default native project root.',
  });
});

it('refuses either historical address before the header fixture can claim it', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE public_address (path TEXT)');
  const count = (statement, ...parameters) => db.prepare(statement).get(...parameters)['COUNT(*)'];
  const insert = db.prepare('INSERT INTO public_address VALUES (?)');
  insert.run('unrelated');
  for (const key of ['page', 'content']) {
    const slugs = headerSlugs(key, count);
    insert.run(slugs[key]);
    assert.throws(() => headerSlugs(key, count), /address history/);
  }
  assert.equal(count('SELECT COUNT(*) FROM public_address'), 3);
});

const receipt = { id: 'entry', contentId: 'body', published: true };

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE tree_node (id, tree_key, parent_id);
    CREATE TABLE navigation_entry (id, target_type, target_value, visible, new_tab, access, labels);
    CREATE TABLE managed_page (id, owner_id, content_id, kind, version, members, labels);
    CREATE TABLE blog_post (id, kind, version, status, trashed);
    CREATE TABLE blog_post_translation (post_id);
    CREATE TABLE blog_post_category (post_id);
    CREATE TABLE blog_post_tag (post_id);
    CREATE TABLE content_block (content_id);
    CREATE TABLE content_language_state (content_id);
    CREATE TABLE content_snapshot (content_id);
    INSERT INTO tree_node VALUES ('entry', 'nav:main', NULL);
    INSERT INTO navigation_entry VALUES ('entry','managed','page',1,0,'everyone','{}');
    INSERT INTO managed_page VALUES ('page','entry','body','page',1,'[]','{}');
    INSERT INTO blog_post VALUES ('body','page',2,'published',0);
    INSERT INTO blog_post_translation VALUES ('body');
  `);
  return db;
}

const share = "INSERT INTO managed_page VALUES ('other','owner','body','page',1,'[]','{}')";
const remove = "DELETE FROM managed_page WHERE id = 'page';";

it('refuses changed or shared header fixtures before requesting Page removal', async t => {
  for (const change of [
    "INSERT INTO tree_node VALUES ('child','nav:main','entry')",
    `INSERT INTO managed_page VALUES ('list','owner',NULL,'listing',1,'["page"]','{}')`,
    "INSERT INTO navigation_entry VALUES ('alias','managed','page',1,0,'everyone','{}')",
    share,
    'UPDATE navigation_entry SET visible = 0',
    'UPDATE managed_page SET version = 2',
    'UPDATE blog_post SET version = 3',
  ]) {
    const db = fixture(t);
    db.exec(change);
    await assert.rejects(
      removeHeaderFixture(db, receipt, () => assert.fail('Unexpected delete')),
      /changed/,
    );
    assert.ok(db.prepare('SELECT * FROM blog_post').get());
  }
});

it('preserves a new placement or edit after Page removal and rolls back a failed delete', async t => {
  for (const change of [
    share,
    'UPDATE blog_post SET version = 3',
    "CREATE TRIGGER refuse BEFORE DELETE ON blog_post BEGIN SELECT RAISE(ABORT,'refused'); END;",
  ]) {
    const db = fixture(t);
    await assert.rejects(
      removeHeaderFixture(db, receipt, () => {
        db.exec(remove + change);
        return Promise.resolve();
      }),
      /in use|changed|refused/,
    );
    assert.ok(db.prepare('SELECT * FROM blog_post').get());
    assert.ok(db.prepare('SELECT * FROM blog_post_translation').get());
    if (change === share)
      assert.ok(db.prepare("SELECT * FROM managed_page WHERE content_id = 'body'").get());
  }
});

it('removes only the unchanged orphan after publication or a failed publish', async t => {
  for (const published of [true, false]) {
    const db = fixture(t);
    if (!published) db.exec("UPDATE blog_post SET status = 'draft', version = 1");
    db.exec("INSERT INTO blog_post_translation VALUES ('other')");
    await removeHeaderFixture(db, { ...receipt, published }, () => {
      db.exec(remove);
      return Promise.resolve();
    });
    assert.equal(db.prepare('SELECT * FROM blog_post').get(), undefined);
    assert.deepEqual(
      db
        .prepare('SELECT post_id FROM blog_post_translation')
        .all()
        .map(row => row.post_id),
      ['other'],
    );
  }
});

import type { DatabaseSync } from 'node:sqlite';

import type { AdminAccount } from './admin';

function readPassword(create: () => string): string {
  try {
    return create().trim().split('\n').at(-1) ?? '';
  } catch {
    // A subprocess error may contain the generated password in stdout.
    throw new Error('Header administrator creation failed.');
  }
}

export async function withHeaderAdmin(
  email: string,
  create: (address: string) => string,
  use: (account: AdminAccount) => Promise<void>,
  cleanup: (address: string) => Promise<void>,
): Promise<void> {
  // Only the console honours this override. Cleanup always uses the checkout's SQLite file (issue 2055).
  if (process.env['DOCKER_LIST_ROOT'])
    throw new Error('Header administrator requires the default native project root.');

  // Creation can commit before the console fails to print the password (issue 2055).
  try {
    const password = readPassword(() => create(email));
    if (!password) throw new Error('Missing header administrator password.');
    await use({ email, password });
  } finally {
    await cleanup(email);
  }
}

// A new root has no path prefix. Check both claims across all scopes and languages (issue 2055).
export function headerSlugs(
  id: string,
  count: (statement: string, ...parameters: string[]) => number,
): { page: string; content: string } {
  const page = 'header-' + id;
  const content = 'content-' + id;
  if (count('SELECT COUNT(*) FROM public_address WHERE path IN (?, ?)', page, content) !== 0)
    throw new Error('Header fixture would overwrite address history.');
  return { page, content };
}

export interface HeaderFixture {
  id: string;
  contentId: string;
  published: boolean;
}

// Only the native SQLite fixture has one translation, no blocks or language states
// and exactly one optional publish. The API has no conditional orphan delete (issue 2055).
export async function removeHeaderFixture(
  db: DatabaseSync,
  { id, contentId, published }: HeaderFixture,
  removeLeaf: () => Promise<void>,
): Promise<void> {
  const unchanged = db.prepare(`
    SELECT 1 FROM blog_post WHERE id = ? AND kind = 'page' AND trashed = 0
      AND version = ? AND status = ?
      AND NOT EXISTS (SELECT 1 FROM content_block WHERE content_id = blog_post.id)
      AND NOT EXISTS (SELECT 1 FROM content_language_state WHERE content_id = blog_post.id)
      AND NOT EXISTS (SELECT 1 FROM content_snapshot WHERE content_id = blog_post.id)
      AND NOT EXISTS (SELECT 1 FROM blog_post_category WHERE post_id = blog_post.id)
      AND NOT EXISTS (SELECT 1 FROM blog_post_tag WHERE post_id = blog_post.id)
      AND (SELECT COUNT(*) FROM blog_post_translation WHERE post_id = blog_post.id) = 1
  `);
  const checkContent = (): void => {
    if (!unchanged.get(contentId, published ? 2 : 1, published ? 'published' : 'draft'))
      throw new Error('Header content changed.');
  };

  // Read after obtaining the API revisions. Check placements in every root (issue 2055).
  const leaf = db
    .prepare(`
    SELECT p.id FROM managed_page p
    JOIN navigation_entry e ON e.id = p.owner_id AND e.target_type = 'managed' AND e.target_value = p.id
    JOIN tree_node n ON n.id = e.id AND n.tree_key = 'nav:main' AND n.parent_id IS NULL
    WHERE p.owner_id = ? AND p.content_id = ? AND p.kind = 'page' AND p.version = 1
      AND e.visible = 1 AND e.new_tab = 0 AND e.access = 'everyone' AND e.labels = p.labels
      AND json_array_length(p.members) = 0
      AND NOT EXISTS (SELECT 1 FROM tree_node WHERE parent_id = e.id)
      AND NOT EXISTS (SELECT 1 FROM managed_page m, json_each(m.members) member WHERE member.value = p.id)
      AND NOT EXISTS (SELECT 1 FROM managed_page m WHERE m.content_id = p.content_id AND m.id <> p.id)
      AND NOT EXISTS (SELECT 1 FROM navigation_entry a WHERE a.target_type = 'managed'
                      AND a.target_value = p.id AND a.id <> e.id)
  `)
    .get(id, contentId);
  if (!leaf) throw new Error('Header Page changed or is in use.');
  checkContent();
  await removeLeaf();

  // A placement may have been added after the API committed. Hold the writer lock
  // from the orphan check through both deletes. Never detach a new owner (issue 2055).
  db.exec('BEGIN IMMEDIATE');
  try {
    checkContent();
    if (db.prepare('SELECT 1 FROM managed_page WHERE content_id = ?').get(contentId))
      throw new Error('Header content is in use.');
    db.prepare('DELETE FROM blog_post_translation WHERE post_id = ?').run(contentId);
    db.prepare('DELETE FROM blog_post WHERE id = ?').run(contentId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

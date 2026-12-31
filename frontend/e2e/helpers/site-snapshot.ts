import { lstatSync, mkdirSync, realpathSync, rmdirSync } from 'node:fs';
import { type DatabaseSync } from 'node:sqlite';

// Only the serial native jobs own these tables. Some belong to optional modules or
// one content model. Never rewind sessions, accounts, mail or worker queues.
const tables = [
  'settings',
  'module_settings',
  'module_state',
  'content_setting',
  'tree_root_catalog',
  'tree_root',
  'tree_key',
  'tree_node',
  'navigation_entry',
  'managed_page_catalog',
  'managed_page',
  'public_address',
  'page',
  'page_path',
  'page_translation',
  'page_content',
  'page_language_state',
  'page_public_content',
  'page_snapshot',
  'page_category',
  'page_tag',
  'content',
  'content_block',
  'content_block_text',
  'content_language_state',
  'content_snapshot',
  'blog_post',
  'blog_post_translation',
  'blog_post_category',
  'blog_post_tag',
  'blog_term',
  'blog_term_alias',
  'blog_term_translation',
  'post_comment',
  'media_asset',
  'media_folder',
];

export function ownsSite(project: string, file: string, evidence: boolean): boolean {
  return (
    !evidence &&
    (project === 'content-v4' ||
      (project === 'admin' && /^(pages|navigation)\.spec\.ts$/.test(file)))
  );
}

/** Only the fresh file reserved before migration in the isolated CI job may be rewound. */
export function verifyTarget(path: string, env: NodeJS.ProcessEnv): void {
  const file = lstatSync(path, { bigint: true });
  if (
    env['CI'] !== 'true' ||
    env['E2E_NATIVE_MAIL'] !== '1' ||
    env['UX_EVIDENCE_DIR'] ||
    env['E2E_SNAPSHOT_DB'] !== `${file.dev}:${file.ino}` ||
    !file.isFile() ||
    file.nlink !== 1n ||
    (file.mode & 0o077n) !== 0n ||
    (env['E2E_BASE_URL'] ?? 'http://localhost:10252') !== 'http://localhost:10252' ||
    (env['E2E_API_URL'] ?? 'http://127.0.0.1:10201') !== 'http://127.0.0.1:10201' ||
    (env['ADMIN_E2E_PORT'] ?? '10244') !== '10244' ||
    (env['E2E_ADMIN_URL'] ?? 'http://localhost:10244/admin/') !== 'http://localhost:10244/admin/'
  )
    throw new Error('Site restoration requires the isolated native job database.');
}

/** Connection-local copies survive a timeout. The case lock spans browser writes without blocking SQLite. */
export async function withSiteSnapshot(
  db: DatabaseSync,
  run: () => Promise<void>,
  target?: string,
): Promise<void> {
  let lock: string | undefined;
  const verify = (): void => {
    const path = db.location();
    if (!path && !target) return; // Private in-memory database.
    if (!target || path !== realpathSync(target)) throw new Error('Wrong snapshot database.');
    verifyTarget(target, process.env);
  };
  try {
    verify();
    if (target) {
      mkdirSync(target + '.snapshot', { mode: 0o700 });
      lock = target + '.snapshot';
    }
    db.exec('PRAGMA temp_store = MEMORY; BEGIN');
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
    const saved = tables.filter(table => exists.get(table));
    for (const table of saved) {
      db.exec(`CREATE TEMP TABLE saved_${table} AS SELECT * FROM main."${table}"`);
    }
    db.exec('COMMIT');
    try {
      await run();
    } finally {
      // Replace both sides of relationships together, including deleted rows,
      // order and revision counters. A failed restore rolls back on close.
      verify();
      db.exec('BEGIN IMMEDIATE; PRAGMA defer_foreign_keys = ON');
      for (const table of [...saved].reverse()) db.exec(`DELETE FROM main."${table}"`);
      for (const table of saved)
        db.exec(`INSERT INTO main."${table}" SELECT * FROM saved_${table}`);
      db.exec('COMMIT');
    }
  } finally {
    db.close();
    if (lock) rmdirSync(lock);
  }
}

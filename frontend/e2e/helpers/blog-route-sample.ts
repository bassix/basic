import { randomUUID } from 'node:crypto';

import { sql } from './native';
import { FIRST_LOCALE } from './site-languages';

/** Temporary draft for route inventories: no demo content or publication journey. */
export function blogRouteSample(): { id: string; remove: () => void } {
  const id = randomUUID();
  sql("INSERT INTO blog_post (id, category_ids, status) VALUES (?, '[]', 'draft')", id);
  sql(
    `INSERT INTO blog_post_translation
    (id, post_id, locale, title, slug, excerpt, body_markdown, noindex, nofollow)
    VALUES (?, ?, ?, 'Route inventory post', ?, 'A draft for the admin route inventory.', '## Draft\n\nInventory content.', 0, 0)`,
    randomUUID(),
    id,
    FIRST_LOCALE,
    `route-inventory-${id}`,
  );
  return {
    id,
    remove: () => {
      sql('DELETE FROM blog_post_translation WHERE post_id = ?', id);
      sql('DELETE FROM blog_post WHERE id = ?', id);
    },
  };
}

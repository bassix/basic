import { randomUUID } from 'node:crypto';

import { sql } from './native';
import { FIRST_LOCALE } from './site-languages';

/** A passwordless record for route inventories, removed after measurement; no registration or mail flow. */
export function customerRouteSample(): { id: string; remove: () => void } {
  const id = randomUUID();
  sql(
    `INSERT INTO app_user
      (id, email, display_name, profiles, status, locale, security_version, created_at)
      VALUES (?, ?, 'Route inventory customer', '["ROLE_CUSTOMER"]', 'pending', ?, 1, ?)`,
    id,
    `route-inventory-${id}@example.invalid`,
    FIRST_LOCALE,
    new Date().toISOString().slice(0, 19).replace('T', ' '),
  );
  return { id, remove: () => sql('DELETE FROM app_user WHERE id = ?', id) };
}

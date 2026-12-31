import { type AdminNavigation } from '@basic/api';
import { type APIRequestContext } from '@playwright/test';

/** The native admin project runs serially. Snapshot entry IDs, then remove only entries created by this spec. */
export async function navigationCleanup(
  client: APIRequestContext,
  api: string,
  origin: string,
): Promise<() => Promise<void>> {
  const roots = ['nav:main', 'nav:footer'];
  const read = async (root: string): Promise<AdminNavigation> => {
    const response = await client.get(api + '/api/admin/pages', { params: { root } });
    if (response.status() !== 200) throw new Error(`Cannot read ${root} for fixture cleanup.`);
    return response.json() as Promise<AdminNavigation>;
  };
  const snapshots = await Promise.all(roots.map(read));
  return async () => {
    for (const [index, root] of roots.entries()) {
      const original = snapshots[index];
      if (!original) throw new Error('The navigation snapshot is missing.');
      const retained = new Set(original.items.map(row => row.id));
      let current = await read(root);
      // Remove children before parents, reading fresh revisions after each mutation.
      const created = current.items
        .filter(row => !retained.has(row.id))
        .sort((a, b) => b.depth - a.depth);
      for (const entry of created) {
        const response = await client.delete(api + '/api/admin/pages/' + entry.id, {
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          params: {
            root,
            revision: String(current.revision),
            routesRevision: current.routesRevision ?? '',
            confirm: 'true',
            confirmPaths: 'true',
            confirmMembershipRemoval: 'true',
          },
        });
        if (response.status() !== 204)
          throw new Error(`Cannot remove a ${root} fixture entry (${response.status()}).`);
        current = await read(root);
      }
    }
  };
}

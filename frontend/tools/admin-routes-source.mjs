import { STARTER_ADMIN_MODULES } from '../libs/core/features/admin-layout/admin-modules.ts';

// Read route metadata without resolving a component, guard or project provider.
function platformPaths() {
  const bindings = {
    adminPage: page => page,
    canCreate: () => undefined,
    legacy: path => ({ path }),
    adminRedirect: () => undefined,
  };
  function paths(routes, parent = '') {
    return routes.flatMap(route => {
      const path = [parent, route.path].filter(Boolean).join('/');
      return [path, ...paths(route.children ?? [], path)];
    });
  }
  return STARTER_ADMIN_MODULES.flatMap(home =>
    paths([
      ...(home.platformPages?.(bindings) ?? []),
      ...(home.nested?.platformPages(bindings) ?? []),
    ]),
  );
}
// Static reading of the admin route configuration (issue 1297). The E2E specs and the tool test share these
// functions, so a new route, nav entry or parameterized page that the specs do not know fails in seconds, not in a
// release run. Plain source parsing: no Angular, no Playwright.

/**
 * Path segments the route configuration declares (`:kind/:locale` is two); `contact` is only a redirect, `**` the
 * fallback.
 */
export function declaredSegments(source) {
  return [
    ...platformPaths().flatMap(path => path.split('/')),
    ...[...source.matchAll(/\bpath:\s*'([^']+)'/g)]
      .flatMap(match => (match[1] ?? '').split('/'))
      .filter(segment => segment !== '**' && segment !== 'contact'),
  ];
}

/** Nested literal paths of the routes of the frame, parameters kept (found by the indentation of `path:` lines). */
export function framePaths(source) {
  const stack = [];
  const paths = platformPaths();

  for (const [, space = '', path = ''] of source.matchAll(/^( +)path: '([^']*)',$/gm)) {
    while ((stack.at(-1)?.indent ?? -1) >= space.length) stack.pop();
    if (path.includes('*')) continue;
    stack.push({ indent: space.length, path });
    paths.push(
      stack
        .map(entry => entry.path)
        .filter(Boolean)
        .join('/'),
    );
  }

  return paths;
}

/** The homes of the sidebar: one descriptor per starter module (`STARTER_ADMIN_MODULES`, admin-modules.ts). */
export { STARTER_ADMIN_MODULES };

/**
 * Every entry of the homes with its home, in the order of the descriptors (a home without entries is its own
 * entry).
 */
export function navEntries(homes) {
  return homes.flatMap(home =>
    (home.opens === undefined ? home.entries : [home.opens]).map(entry => ({
      home: home.id,
      title: entry.title,
      permission: entry.permission,
      contentModel: entry.contentModel,
      module: entry.module ?? home.module,
    })),
  );
}

/** Action -> profiles that hold it (union of the rows) from the generated `docs/permissions.md`. */
export function permissionProfiles(markdown) {
  const holders = new Map();

  for (const [, action, profiles] of markdown.matchAll(
    /^\|[^|]*\|[^|]*\| `([^`]+)` \| ([^|]*) \|(?:[^|\n]*\|)?$/gm,
  )) {
    const set = holders.get(action) ?? new Set();

    for (const profile of profiles.split(',')) set.add(profile.trim());
    holders.set(action, set);
  }

  return holders;
}

/** Neutral actions declared by the backend's opt-in ContentPermissionCatalog. */
export function contentPermissionActions(catalogSource) {
  return new Set([...catalogSource.matchAll(/'([a-z]+(?:\.[a-z]+)+)'/g)].map(match => match[1]));
}

/**
 * The flat v3 navigation a profile sees: the homes of the work slot, then those of the foot slot, each by order; a home
 * with entries as its label followed by its entries, a home without entries as its label alone. A home shows only
 * with an entry the profile may open while its module is on. `label` turns a title key into the shown text.
 * V4-only entries are checked against the content catalog or documented core permissions before this legacy
 * comparison excludes them.
 */
export function expectedNavigation({
  homes,
  holders,
  profile,
  label,
  modules,
  v4Actions = new Set(),
}) {
  const shown = entry => {
    if (entry.contentModel === 'v4') {
      if (
        entry.permission !== undefined &&
        !v4Actions.has(entry.permission) &&
        !holders.has(entry.permission)
      ) {
        throw new Error(
          `permission "${entry.permission}" of "${entry.title}" is not in ContentPermissionCatalog or docs/permissions.md`,
        );
      }

      return false;
    }
    if ([entry.module, entry.requiresModule].some(id => id !== undefined && !modules.has(id)))
      return false;
    if (entry.permission === undefined) return true;
    const permissions = [entry.permission, ...(entry.alternativePermissions ?? [])];
    for (const permission of permissions) {
      if (!holders.has(permission)) {
        throw new Error(
          `permission "${permission}" of "${entry.title}" is not in docs/permissions.md`,
        );
      }
    }

    return permissions.some(permission => holders.get(permission).has(profile));
  };
  const slot = { work: 0, foot: 1 };
  const ordered = [...homes].sort((a, b) => slot[a.slot] - slot[b.slot] || a.order - b.order);

  return ordered.flatMap(home => {
    if (home.module !== undefined && !modules.has(home.module)) return [];
    if (home.opens !== undefined) return shown(home.opens) ? [label(home.label)] : [];
    const entries = home.entries.filter(shown);

    return entries.length === 0
      ? []
      : [label(home.label), ...entries.map(entry => label(entry.title))];
  });
}

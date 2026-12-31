import { PRIMARY_OUTLET, type Router, type UrlTree } from '@angular/router';

/** Route-declared secrets stay in the task's memory and never enter a rendered link. */
export function publicRouteUrl(router: Router): UrlTree {
  let route = router.routerState.snapshot.root;
  while (route.firstChild) route = route.firstChild;
  const secrets = (route.data['secretQueryParams'] as readonly string[] | undefined) ?? [];
  const tree = router.parseUrl(router.url);
  tree.queryParams = Object.fromEntries(
    Object.entries(tree.queryParams).filter(([key]) => !secrets.includes(key)),
  );
  const primary = tree.root.children[PRIMARY_OUTLET];
  const hidden = new Set<number>();
  let offset = 0;
  for (const part of route.pathFromRoot) {
    const params =
      (part.routeConfig?.data?.['secretPathParams'] as readonly string[] | undefined) ?? [];
    part.routeConfig?.path?.split('/').forEach((segment, index) => {
      if (segment.startsWith(':') && params.includes(segment.slice(1))) hidden.add(offset + index);
    });
    offset += part.url.length;
  }
  if (primary) primary.segments = primary.segments.filter((_, index) => !hidden.has(index));
  return tree;
}

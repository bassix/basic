// resolveRoute maps a location hash to a known route; anything unknown (or inherited from Object.prototype) falls back.
export const DEFAULT_ROUTE = "dashboard";
export const resolveRoute = (requested, routes, fallback = DEFAULT_ROUTE) => (Object.hasOwn(routes, requested) ? requested : fallback);

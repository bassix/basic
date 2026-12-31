// Both live conversation links and archived rows use this bound.
export const LOG_PAGE_SIZE = 20;
export function logPageSize(params) {
  const size = params.get("size");
  return /^[1-9]\d{0,2}$/.test(size ?? "") && Number(size) <= 100 ? Number(size) : LOG_PAGE_SIZE;
}

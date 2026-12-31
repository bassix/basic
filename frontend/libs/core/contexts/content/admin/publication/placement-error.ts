import { type ApiError } from '@basic/api';

export function placementError(problem: ApiError): string | undefined {
  const listing = problem.violations.find(v => v.field === 'listingId');
  if (listing?.code === 'listing_full') return 'admin.pages.area.listingFull';
  if (listing?.code === 'immutable') return 'admin.pages.area.moveListing';
  if (listing?.code === 'invalid') return 'admin.pages.area.noListing';
  if (problem.violations.some(v => v.field === 'slug' && v.code === 'invalid'))
    return 'admin.pages.invalidUrl';
  return undefined;
}

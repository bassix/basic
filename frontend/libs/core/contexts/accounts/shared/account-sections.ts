import { type AdminMe } from '@basic/api';
import { pagePaths } from '@basic/i18n';

export const ACCOUNT_SECTIONS = ['profile', 'security', 'privacy'] as const;
export type AccountSection = (typeof ACCOUNT_SECTIONS)[number];

export function accountPage(section: AccountSection | 'addresses'): string {
  return 'account/' + section;
}

export function accountEntries(
  me: AdminMe | null,
): readonly { id: string; label: string; page: string }[] {
  return [
    ...ACCOUNT_SECTIONS.map(id => ({ id, label: 'account.area.nav.' + id, page: accountPage(id) })),
    ...(me?.accountEntries ?? []).filter(entry => pagePaths(entry.page).length > 0),
  ];
}

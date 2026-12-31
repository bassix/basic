import { type AdminMe } from '../../contexts/accounts/api/admin/auth';
import {
  type CampaignRecipientQuery,
  type CampaignRecipientRead,
} from '../../contexts/email/api/outbox-recipients';
import { ApiError } from '../api-error';

/** Synthetic rows shared by the two fake transports, after their independent permission checks. */
export function fakeRecipientRead(
  query: CampaignRecipientQuery,
  account: AdminMe | null,
): CampaignRecipientRead {
  const can = (permission: string): boolean => account?.permissions.includes(permission) === true;
  const module = account?.modules?.includes('newsletter') === true;
  const read =
    query.entry === 'outbox'
      ? can('mail.outbox.read') && can('mail.outbox.manage')
      : module && can('newsletter.campaigns.send');
  const canSearch = read && (query.entry === 'outbox' || can('newsletter.subscribers.read'));
  if (!read || (query.search && !canSearch)) throw new ApiError(403);
  const rows: CampaignRecipientRead['items'] = Array.from({ length: 240 }, (_, index) => ({
    id: `recipient-${index}`,
    identity: index === 239 ? 'internal' : index === 238 ? 'anonymous' : 'recipient',
    subscriberId:
      index < 238 && module && can('newsletter.subscribers.read') ? `subscriber-${index}` : null,
    ...(index < 238 && canSearch
      ? {
          address: `recipient.${index}@example.org`,
          name: index % 2 === 0 ? 'Élodie, "Example"' : null,
        }
      : {}),
    sending: index < 210 ? 'failed' : 'accepted',
    reason: index < 210 ? 'smtp_550' : null,
    attempts: index < 210 ? 2 : 1,
    acceptedAt: index < 210 ? null : '2026-11-24T12:30:00Z',
    route: 'sink',
    deliveryReport: index === 220 ? { kind: 'bounced', at: '2026-11-24T13:00:00Z' } : null,
  }));
  const sending =
    query.sending === 'sent' ? 'accepted' : query.sending === 'waiting' ? 'queued' : query.sending;
  const matching = rows.filter(
    row =>
      (!sending || row.sending === sending) &&
      (!query.search || row.address?.includes(query.search.toLowerCase())) &&
      (!query.report ||
        (query.report === 'any'
          ? row.deliveryReport !== null
          : query.report === 'none'
            ? row.deliveryReport === null
            : row.deliveryReport?.kind === query.report)),
  );
  const pages = Math.max(1, Math.ceil(matching.length / query.size));
  const page = Math.min(query.page, pages);
  return {
    items: matching.slice((page - 1) * query.size, page * query.size),
    total: matching.length,
    page,
    pages,
    canSearch,
    retryAvailable: module && can('newsletter.campaigns.send'),
  };
}

/** Synthetic page export only; no real admin request or persistent recipient cache. */
export function fakeRecipientExport(query: CampaignRecipientQuery, account: AdminMe | null): Blob {
  if (
    !account?.permissions.includes('newsletter.export') ||
    !account.permissions.includes('newsletter.subscribers.read')
  )
    throw new ApiError(403);
  const page = fakeRecipientRead(query, account);
  return syntheticRecipientCsv(
    page.items
      .filter(row => row.identity === 'recipient' && row.address)
      .map(row => [
        row.address ?? '',
        row.name ?? '',
        row.sending ?? 'unknown',
        row.reason ?? '',
        row.acceptedAt ?? '',
        row.deliveryReport?.kind ?? 'none',
        row.deliveryReport?.at ?? '',
        'Example campaign',
      ]),
  );
}

export function syntheticRecipientCsv(rows: readonly (readonly string[])[]): Blob {
  const header = [
    'Primary Email',
    'Display Name',
    'Sending',
    'Reason',
    'Accepted at',
    'Delivery report',
    'Report at',
    'Campaign',
  ];
  const line = (cells: readonly string[]): string =>
    cells
      .map((value, index) => {
        const clean = index === 1 ? value : value.replace(/\p{C}/gu, ' ');
        return (
          '"' +
          (/^[\p{Z}\p{C}\p{M}]*[=+@\t\r-]/u.test(clean) ? "'" : '') +
          clean.replace(/"/g, '""') +
          '"'
        );
      })
      .join(',') + '\r\n';
  return new Blob([line(header), ...rows.map(line)], { type: 'text/csv;charset=utf-8' });
}

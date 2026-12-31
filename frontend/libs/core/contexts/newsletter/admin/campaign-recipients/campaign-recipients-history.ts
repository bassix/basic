import { type CampaignRecipientQuery } from '../../api/campaign-recipients';

export const INSPECTION_STATE = 'bxCampaignRecipients';
export interface RecipientReturnState extends CampaignRecipientQuery {
  readonly accountId: string;
  readonly sessionKey: string;
}

/** History is untrusted input; rebuild an allowlisted value, never restore rows or arbitrary fields. */
export function recipientReturnState(value: unknown): RecipientReturnState | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const text = (key: string, max: number): boolean =>
    typeof row[key] === 'string' &&
    row[key].length > 0 &&
    row[key].length <= max &&
    !/\p{C}/u.test(row[key]);
  if (
    (row['entry'] !== 'outbox' && row['entry'] !== 'campaign') ||
    !text('campaignId', 128) ||
    !/^[A-Za-z0-9-]+$/.test(row['campaignId'] as string) ||
    !text('accountId', 128) ||
    !text('sessionKey', 200) ||
    typeof row['page'] !== 'number' ||
    !Number.isSafeInteger(row['page']) ||
    row['page'] < 1 ||
    row['page'] > 100000 ||
    ![20, 25, 50].includes(row['size'] as number) ||
    !['', 'waiting', 'sending', 'sent', 'failed', 'unknown', 'cancelled'].includes(
      row['sending'] as string,
    ) ||
    !['', 'any', 'none', 'bounced', 'policy', 'delayed'].includes(row['report'] as string) ||
    typeof row['search'] !== 'string' ||
    row['search'].length > 120 ||
    /\p{C}/u.test(row['search'])
  )
    return null;
  return {
    entry: row['entry'],
    campaignId: row['campaignId'] as string,
    accountId: row['accountId'] as string,
    sessionKey: row['sessionKey'] as string,
    page: row['page'],
    size: row['size'] as number,
    search: row['search'],
    sending: row['sending'] as RecipientReturnState['sending'],
    report: row['report'] as RecipientReturnState['report'],
  };
}

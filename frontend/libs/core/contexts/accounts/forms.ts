import { type AccountDetails } from './shared/account-details/account-details';

export type { AccountDetails };
export { AccountConfirm, accountActionLabel } from './shared/account-confirm/account-confirm';
export { afterAnswer, focusResult } from './shared/focus-result';
export { LinkMemory } from './shared/link-memory';

export function loadAccountDetails(): Promise<typeof AccountDetails> {
  return import('./shared/account-details/account-details').then(m => m.AccountDetails);
}

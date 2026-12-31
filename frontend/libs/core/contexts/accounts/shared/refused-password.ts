import { type FieldTree } from '@angular/forms/signals';

/** A refused credential is discarded; the alert explains the refusal until the next attempt. */
export function clearRefusedPassword(password: FieldTree<string>, status: number): void {
  if (status > 0 && status < 500 && status !== 429) password().reset('');
}

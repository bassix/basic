import { Injectable } from '@angular/core';

/** One filled-in field as the visitor sent it: the Transloco key of the form's own label and the value as typed. */
export interface ContactSentField {
  readonly label: string;
  readonly value: string;
}

/** What the visitor sent: the filled-in fields in the order of the form and the moment of sending (epoch ms). */
export interface ContactSent {
  readonly fields: readonly ContactSentField[];
  readonly sentAt: number;
}

/**
 * Hands the sent entries from the form to the thanks page in the memory of this tab only: never in the URL,
 * the history state, a cookie or a storage, never from the server. The thanks page takes them once, so a reload, a
 * later visit or the no-JS path shows the thanks page without them.
 */
@Injectable({ providedIn: 'root' })
export class ContactSentStore {
  private sent: ContactSent | null = null;

  public hand(sent: ContactSent): void {
    this.sent = sent;
  }

  /** The entries handed over, once; afterwards the store is empty. */
  public take(): ContactSent | null {
    const sent = this.sent;

    this.sent = null;

    return sent;
  }
}

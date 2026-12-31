import { Injectable } from '@angular/core';

/** One navigation in this tab, held only in memory. It contains no account data and is never persisted. */
@Injectable({ providedIn: 'root' })
export class CloseReceipt {
  private next: 'account' | 'customer' | null = null;
  private current: 'account' | 'customer' | null = null;

  public issue(staff: boolean): void {
    this.next = staff ? 'customer' : 'account';
  }

  public enter(): boolean {
    this.current = this.next;
    this.next = null;
    return this.current !== null;
  }

  public take(): 'account' | 'customer' | null {
    const result = this.current;
    this.current = null;
    return result;
  }

  public clear(): void {
    this.next = null;
    this.current = null;
  }
}

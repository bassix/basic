import { effect, Injectable, inject, signal } from '@angular/core';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';

/** Search survives a detail visit in this tab, and leaves no URL, storage or session-history trace. */
@Injectable({ providedIn: 'root' })
export class CustomerSearch {
  public readonly value = signal('');
  constructor() {
    const session = inject(AdminSession);
    effect(() => {
      session.generation();
      this.value.set('');
    });
  }
}

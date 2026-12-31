import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';

/** Pass names and addresses to a directory without putting them in URLs or browser storage. */
@Injectable({ providedIn: 'root' })
export class DirectoryQuery {
  private readonly view = inject(DOCUMENT).defaultView;
  private readonly pending = new Map<string, { account: string; query: string }>();

  public prepare(account: string, query: string, newTab: boolean): string {
    const key = 'find-' + this.view?.crypto.randomUUID();
    if (newTab && this.view?.BroadcastChannel) {
      const channel = new this.view.BroadcastChannel(key);
      channel.onmessage = event => {
        if (event.data !== account) return;
        channel.postMessage({ query });
        channel.close();
      };
      this.view.setTimeout(() => channel.close(), 30000);
    } else {
      this.pending.set(key, { account, query });
      this.view?.setTimeout(() => this.pending.delete(key), 30000);
    }
    return '#' + key;
  }

  public receive(account: () => string | undefined, apply: (query: string) => void): void {
    const destroy = inject(DestroyRef);
    let channel: BroadcastChannel | undefined;
    destroy.onDestroy(() => channel?.close());
    inject(ActivatedRoute)
      .fragment?.pipe(takeUntilDestroyed())
      .subscribe(key => {
        channel?.close();
        if (!key || !/^find-[a-f0-9-]{36}$/.test(key)) return;
        const query = this.pending.get(key);
        if (query !== undefined) {
          this.pending.delete(key);
          if (query.account === account()) apply(query.query);
        } else if (this.view?.BroadcastChannel && account()) {
          const listener = new this.view.BroadcastChannel(key);
          channel = listener;
          listener.onmessage = event => {
            const data: unknown = event.data;
            if (
              typeof data === 'object' &&
              data !== null &&
              'query' in data &&
              typeof data.query === 'string'
            ) {
              apply(data.query.slice(0, 100));
              listener.close();
            }
          };
          listener.postMessage(account());
          this.view.setTimeout(() => listener.close(), 30000);
        }
      });
  }
}

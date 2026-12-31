import { afterNextRender, DestroyRef, Injectable, inject } from '@angular/core';

type SessionEvent = 'signed-out' | 'identity-replaced';

/** Both entries announce session loss or replacement; no identity or credential crosses the tab boundary. */
@Injectable({ providedIn: 'root' })
export class SessionBroadcast {
  private channel: BroadcastChannel | null = null;
  private readonly listeners = new Set<(event: SessionEvent) => void>();

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof BroadcastChannel === 'undefined') return;
      this.channel = new BroadcastChannel('bx-session');
      this.channel.onmessage = (event: MessageEvent<unknown>) => {
        if (event.data === 'signed-out' || event.data === 'identity-replaced') {
          for (const listener of this.listeners) listener(event.data);
        }
      };
    });
    destroy.onDestroy(() => this.channel?.close());
  }

  public listen(listener: (event: SessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public publish(event: SessionEvent = 'signed-out'): void {
    this.channel?.postMessage(event);
  }
}

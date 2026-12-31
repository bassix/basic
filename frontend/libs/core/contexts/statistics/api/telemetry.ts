import { Injectable } from '@angular/core';

/** The closed message of `POST /api/telemetry`: a route path without query or fragment, and a bare referrer host. */
export interface UsageMessage {
  readonly event: 'pageview' | 'notfound';
  readonly path: string;
  readonly referrer?: string;
}

/**
 * The usage counting of the public app (plan 34, R-34-20). A plain `fetch`, not the HttpClient: the message is
 * anonymous (`credentials: 'omit'`, no cookie in either direction), survives a page change (`keepalive`) and is never
 * awaited or retried; any failure is ignored. Browser only: the server render never sends it.
 */
@Injectable({ providedIn: 'root' })
export class TelemetryApi {
  public send(message: UsageMessage): void {
    fetch('/api/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
      // A same-origin Referer could otherwise carry the full access link.
      referrer: '',
      keepalive: true,
      credentials: 'omit',
    }).catch(() => undefined);
  }
}

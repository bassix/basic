import { isPlatformServer } from '@angular/common';
import {
  Injectable,
  PLATFORM_ID,
  TransferState,
  inject,
  makeStateKey,
  signal,
} from '@angular/core';
import { GreetingApi } from '@basic/api';
import { catchError, map, of, timeout } from 'rxjs';

/** What the hero shows when the API gives no usable name: any failure, an empty list, a malformed body. */
export const GREETING_FALLBACK = 'World';

/** A stalled API must neither hang the server render nor keep the button disabled: after this it is a failure. */
export const GREETING_TIMEOUT_MS = 4000;

const GREETING_STATE = makeStateKey<string>('greeting');

function readName(body: unknown): string {
  const name = (body as { name?: unknown } | null)?.name;

  return typeof name === 'string' && name.trim() !== '' ? name.trim() : GREETING_FALLBACK;
}

/**
 * The name the hero greets. The server asks `GET /api/greeting` and hands the resolved value (the fallback included)
 * to the browser through TransferState, so the first browser render equals the server markup and the browser asks
 * again only for `refresh()` or when the home page is reached by a client-side navigation.
 */
@Injectable({ providedIn: 'root' })
export class GreetingService {
  private readonly api = inject(GreetingApi);
  private readonly state = inject(TransferState);
  private readonly server = isPlatformServer(inject(PLATFORM_ID));
  private readonly current = signal<string | null>(null);
  private readonly busy = signal(false);

  /** The name to show; `null` while the first name is on its way. */
  public readonly name = this.current.asReadonly();
  public readonly loading = this.busy.asReadonly();

  constructor() {
    const handed = this.state.get(GREETING_STATE, null);

    if (handed === null) {
      this.refresh();

      return;
    }

    this.state.remove(GREETING_STATE);
    this.current.set(handed);
  }

  /** Fetches the next name; a failure shows the fallback. A second call while one is running does nothing. */
  public refresh(): void {
    if (this.busy()) {
      return;
    }

    this.busy.set(true);
    this.api
      .name()
      .pipe(
        timeout(GREETING_TIMEOUT_MS),
        map(readName),
        catchError(() => of(GREETING_FALLBACK)),
      )
      .subscribe(name => {
        this.current.set(name);
        this.busy.set(false);

        if (this.server) {
          this.state.set(GREETING_STATE, name);
        }
      });
  }
}

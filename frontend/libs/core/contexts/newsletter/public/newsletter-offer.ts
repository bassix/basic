import { Injectable, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { PublicModuleState } from '@basic/api';
import { NewsletterApi } from '@basic/contexts/newsletter/api';
import { catchError, map, of, shareReplay, startWith, switchMap } from 'rxjs';

/** Shares the server's offer across public embeds, including SSR; an inactive module makes no request. */
@Injectable({ providedIn: 'root' })
export class NewsletterOffer {
  private readonly api = inject(NewsletterApi);
  public readonly availability = inject(PublicModuleState)
    .publicActive('newsletter')
    .pipe(
      switchMap(active =>
        active
          ? this.api.publicLists().pipe(
              map(offer => ({ ...offer, loading: false })),
              startWith({ available: false, lists: [], loading: true }),
            )
          : of({ available: false, lists: [], loading: false }),
      ),
      catchError(() => of({ available: false, lists: [], loading: false })),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
  private readonly state = toSignal(this.availability);
  /** NewsletterAvailability already checks the module, sending and public lists on the server. */
  public readonly available = computed(() => this.state()?.available === true);
  public readonly loading = computed(() => this.state()?.loading === true);
  public readonly lists = computed(() => this.state()?.lists ?? []);
}

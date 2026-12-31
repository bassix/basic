import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { MediaAdminApi, type MediaQuery } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import {
  type LeaveConfirmation,
  MEDIA_LIST_PROFILE,
  normalizeAdminListRoute,
} from '@basic/features/admin-layout';
import { firstValueFrom, map } from 'rxjs';

import { MediaBrowser } from './media-browser';
import { MediaPreferences } from './media-preferences';
import { MediaUploadQueue } from './media-upload-queue';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MediaBrowser],
  selector: 'bx-admin-media',
  template: `@if (query(); as query) { <bx-media-browser
    [permissions]="session.me()?.permissions ?? []"
    [userId]="session.me()?.id ?? ''"
    [query]="query"
    (queryChanged)="changeQuery($event)"
    (queryRecovered)="changeQuery($event, true)"
    (viewerClosed)="closeViewer()"
  /> }`,
})
export class AdminMedia implements LeaveConfirmation {
  protected readonly session = inject(AdminSession);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly preferences = inject(MediaPreferences);
  private readonly routeParams = toSignal(this.route.queryParams);
  private readonly resolution = computed(() => {
    const params = this.routeParams();
    const id = this.session.me()?.id;
    if (!params || !id) return undefined;
    return normalizeAdminListRoute(
      params,
      { page: 'page', size: 'limit' },
      MEDIA_LIST_PROFILE,
      this.preferences.readPageSize(id),
    );
  });
  private readonly filters = toSignal(
    this.route.queryParamMap.pipe(
      map((params): MediaQuery => {
        const released = params.get('released');
        const folder = params.get('folder') ?? 'root';
        const scope = params.get('scope');
        const sort = params.get('sort');
        return {
          q: (params.get('q') ?? '').slice(0, 200),
          folder: folder === '' ? 'root' : folder,
          scope: scope === 'folder' || scope === 'subtree' ? scope : 'all',
          sort: sort === 'name' || sort === 'size' ? sort : 'date',
          order: params.get('order') === 'asc' ? 'asc' : 'desc',
          trashed: params.get('trashed') === 'true' ? true : undefined,
          released: released === 'false' ? false : released === 'true' ? true : undefined,
        };
      }),
    ),
  );
  protected readonly query = computed(() => {
    const resolution = this.resolution();
    return resolution
      ? { ...this.filters(), page: resolution.state.page, limit: resolution.state.size }
      : undefined;
  });
  protected changeQuery(query: MediaQuery, replaceUrl = false): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        ...query,
        released: query.released ?? null,
        trashed: query.trashed ? 'true' : null,
      },
      queryParamsHandling: 'merge',
      preserveFragment: true,
      replaceUrl,
    });
  }
  private readonly requestedId = toSignal(
    this.route.queryParamMap.pipe(map(params => params.get('id'))),
  );
  constructor() {
    const api = inject(MediaAdminApi);
    const fragment = toSignal(this.route.fragment);
    const doc = inject(DOCUMENT);
    afterRenderEffect(() => {
      if (fragment() !== 'upload' || !this.browser() || !this.session.can('media.upload')) return;
      const button = doc.getElementById('upload')?.querySelector('button');
      if (!button) return;
      button.focus();
      if (doc.defaultView?.navigator.userActivation?.isActive) button.click();
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParamsHandling: 'preserve',
        replaceUrl: true,
      });
    });
    const queue = inject(MediaUploadQueue);
    // Resolve before mounting the browser; canonical replacement must not trigger a transient request.
    effect(() => {
      const resolution = this.resolution();
      if (!resolution?.needsCanonicalization) return;
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: resolution.queryParams,
        preserveFragment: true,
        replaceUrl: true,
      });
    });
    effect(onCleanup => {
      queue.revealVersion();
      const id = this.requestedId();
      const browser = this.browser();
      if (!id || !browser || !this.session.can('media.read')) return;
      let current = true;
      onCleanup(() => {
        current = false;
      });
      void firstValueFrom(api.get(id))
        .then(asset => {
          if (current) void browser.openUploaded(asset);
        })
        .catch(() => undefined);
    });
  }
  private readonly browser = viewChild(MediaBrowser);
  protected closeViewer(): void {
    if (!this.requestedId()) return;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { id: null },
      queryParamsHandling: 'merge',
      preserveFragment: true,
      replaceUrl: true,
    });
  }
  public canLeave(): boolean | Promise<boolean> {
    return this.browser()?.canLeave() ?? true;
  }
}

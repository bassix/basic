import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  type OnInit,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { PageLoader, StaleBuild } from '@basic/features/stale-build';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

/** Keep recovery independent of the icon and form chunks that may have failed. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  selector: 'bx-load-failure',
  styleUrl: './load-failure.scss',
  template: `@if (inline()) {
    <div class="notice">
      <p role="alert">{{ 'loadFailure.message' | transloco }}</p>
      <button class="link" type="button" (click)="reload()">{{ 'loadFailure.reload' | transloco }}</button>
    </div>
  } @else {
    <main class="notice">
      <div role="alert"><h1>{{ 'loadFailure.message' | transloco }}</h1></div>
      <button class="link" type="button" (click)="reload()">{{ 'loadFailure.reload' | transloco }}</button>
    </main>
  }`,
})
export class LoadFailure implements OnInit {
  public readonly inline = input(false);
  private readonly document = inject(DOCUMENT);
  private readonly loader = inject(PageLoader);
  private readonly stale = inject(StaleBuild);
  private readonly title = inject(Title);
  private readonly texts = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  public ngOnInit(): void {
    if (this.inline()) {
      return;
    }
    // Import errors can contain private URLs. Report only the failure category.
    console.error('Admin authentication page module failed to load.');
    this.texts
      .selectTranslate<string>('loadFailure.message')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(message => this.title.setTitle(message));
  }

  protected reload(): void {
    const target = this.stale.target();

    if (target !== null) {
      this.loader.open(target);
      return;
    }

    this.document.location.reload();
  }
}

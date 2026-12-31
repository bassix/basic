import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ModuleState } from '@basic/api';
import { Switch } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminCommentsApi } from '@basic/contexts/comments/api';
import { TranslocoPipe } from '@jsverse/transloco';

@Component({
  selector: 'bx-post-comment-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Switch, TranslocoPipe],
  templateUrl: './post-comment-settings.html',
  styleUrl: './post-comment-settings.scss',
})
export class PostCommentSettings {
  public readonly post = input<string | null>(null);
  public readonly open = model(true);
  public readonly disabled = input(false);
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  private readonly api = inject(AdminCommentsApi);
  protected readonly summary = rxResource({
    params: () =>
      this.modules.active('comments') && this.post() !== null && this.session.can('comments.read')
        ? (this.post() ?? undefined)
        : undefined,
    stream: ({ params }) => this.api.list({ post: params, view: 'all', pageSize: 1 }),
  });
  protected readonly count = computed(() => {
    const counts = this.summary.value()?.counts;
    return counts
      ? Object.values(counts).reduce((sum, count) => sum + count, 0) - (counts.all ?? 0)
      : 0;
  });
}

import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Badge } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminHint, AdminHints } from '@basic/features/admin-layout';
import { TranslocoPipe } from '@jsverse/transloco';

/** Static media detail excerpt, using the real styles without API or account state. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminHint, Badge, TranslocoPipe],
  providers: [AdminHints, { provide: AdminSession, useValue: { me: () => null } }],
  selector: 'bx-admin-media-detail-demo',
  styleUrl: '../../../contexts/media/admin/media/media-detail.scss',
  template: `<section class="detail" [attr.aria-label]="'styleguide.admin.media-detail.demo.details' | transloco">
    <div role="status"><bx-badge tone="neutral" icon="lock">{{ 'styleguide.admin.media-detail.demo.protectedPreview' | transloco }}</bx-badge></div>
    <h3>{{ 'styleguide.admin.media-detail.demo.usedIn' | transloco }}</h3>
    <ul><li>{{ 'styleguide.admin.media-detail.demo.unused' | transloco }}</li></ul>
    <section><div class="head">
      <h3>{{ 'styleguide.admin.media-detail.demo.previewAccess' | transloco }}</h3>
      <bx-admin-hint hintId="media.preview-access" compact [label]="'styleguide.admin.media-detail.demo.about' | transloco: { topic: ('styleguide.admin.media-detail.demo.previewAccess' | transloco) }">
        {{ 'styleguide.admin.media-detail.demo.previewAccessHelp' | transloco }}
      </bx-admin-hint>
    </div></section>
    <section><div class="head">
      <h3>{{ 'styleguide.admin.media-detail.demo.regeneration.heading' | transloco }}</h3>
      <bx-admin-hint hintId="media.regeneration" compact [label]="'styleguide.admin.media-detail.demo.about' | transloco: { topic: ('styleguide.admin.media-detail.demo.regeneration.heading' | transloco) }">
        {{ 'styleguide.admin.media-detail.demo.regeneration.help' | transloco }}
      </bx-admin-hint>
    </div></section>
  </section>`,
})
export class AdminMediaDetailDemo {}

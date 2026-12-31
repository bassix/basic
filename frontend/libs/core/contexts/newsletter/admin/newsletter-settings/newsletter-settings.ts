import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { MailDeliverabilityApi } from '@basic/api';
import { Alert, Badge, Button, SectionNav, Skeleton } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { newsletterSignUp } from '@basic/contexts/email';
import { TranslocoPipe } from '@jsverse/transloco';

import { ModuleSettingsHeader } from '../../../../features/admin-settings/module-settings-header/module-settings-header';

@Component({
  selector: 'bx-admin-newsletter-settings',
  imports: [
    Alert,
    Badge,
    Button,
    SectionNav,
    Skeleton,
    ModuleSettingsHeader,
    RouterLink,
    TranslocoPipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './newsletter-settings.html',
  styleUrl: './newsletter-settings.scss',
})
export class AdminNewsletterSettings {
  private readonly api = inject(MailDeliverabilityApi);
  protected readonly session = inject(AdminSession);
  protected readonly settings = rxResource({ stream: () => this.api.newsletterSettings() });
  protected readonly signup = computed(() => {
    const data = this.settings.value();
    return data && newsletterSignUp(data.blockedReason, data.hasPublicList);
  });
}

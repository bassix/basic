import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  PendingTasks,
  type ElementRef,
  viewChild,
} from '@angular/core';
import { ModulesAdminApi } from '@basic/api';
import { Button } from '@basic/components';
import { TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { ADMIN } from '../../../../features/admin-language/admin-translation-loader';
import { ModuleCardView } from '../../../../features/admin-modules/module-card/module-card';
import { ModuleSwitchDialog } from '../../../../features/admin-modules/module-switch-dialog/module-switch-dialog';
import { type ModuleCard } from '../../../../features/admin-modules/modules-data';
import { STYLEGUIDE_SCOPE } from '../../styleguide-texts';
import { BuildOutServicesDemo } from '../build-out-services-demo/build-out-services-demo';

import { ModuleFixture } from './module-fixture';
const ADMIN_SCOPE = { scope: 'admin', loader: ADMIN };

/** The real card and confirmation over memory-only state, with a bounded Services workspace beneath. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button, ModuleCardView, ModuleSwitchDialog, BuildOutServicesDemo, TranslocoPipe],
  providers: [
    ModuleFixture,
    { provide: ModulesAdminApi, useExisting: ModuleFixture },
    provideTranslocoScope(STYLEGUIDE_SCOPE, ADMIN_SCOPE),
  ],
  selector: 'bx-build-out-module-demo',
  templateUrl: './build-out-module-demo.html',
  styleUrl: './build-out-module-demo.scss',
})
export class BuildOutModuleDemo {
  protected readonly fixture = inject(ModuleFixture);
  protected readonly open = signal(false);
  private readonly servicesHeading = viewChild<ElementRef<HTMLHeadingElement>>('servicesHeading');
  protected readonly card = computed(
    (): ModuleCard => ({
      id: 'project_services',
      name: 'styleguide.buildOuts.module.name',
      state: this.fixture.active() ? 'on' : 'off',
      purpose: 'styleguide.buildOuts.module.purpose',
      switchable: true,
      facts: ['website', 'admin', 'mail', 'data'].map(key => ({
        label: 'admin.modules.fact.' + key,
        text:
          'styleguide.buildOuts.module.facts.' +
          (key === 'website' && this.fixture.active() ? 'websiteOn' : key),
      })),
    }),
  );
  constructor() {
    const texts = inject(TranslocoService);
    void inject(PendingTasks).run(() =>
      firstValueFrom(texts.selectTranslate('modules.cancel', {}, ADMIN_SCOPE)),
    );
  }
  protected show(): void {
    this.servicesHeading()?.nativeElement.focus();
  }
}

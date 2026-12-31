import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { type CommentPreferences, ModuleState, ModulesAdminApi } from '@basic/api';
import { Alert, Button, FormFieldWrapper, Select, Switch } from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

@Component({
  selector: 'bx-comments-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Alert, Button, FormFieldWrapper, Select, Switch, TranslocoPipe],
  templateUrl: './comments-settings.html',
  styleUrl: './comments-settings.scss',
})
export class CommentsSettings {
  public readonly preferences = model.required<CommentPreferences>();
  public readonly readonly = input(false);
  protected readonly session = inject(AdminSession);
  protected readonly modules = inject(ModuleState);
  private readonly api = inject(ModulesAdminApi);
  private readonly text = inject(TranslocoService);
  private readonly language = toSignal(this.text.langChanges$);
  protected readonly manifest = rxResource({
    params: () =>
      this.session.can('modules.read') && this.session.me()?.contentModel === 'v4'
        ? true
        : undefined,
    stream: () => this.api.list(),
  });
  protected readonly module = computed(() =>
    this.manifest.value()?.find(row => row.id === 'comments'),
  );
  protected readonly available = computed(() => this.module()?.available === true);
  protected readonly audiences = computed(() => {
    this.language();
    return [
      { value: 'everyone', label: this.text.translate('admin.commentsSettings.everyone') },
      ...(this.modules.active('customers')
        ? [{ value: 'customers', label: this.text.translate('admin.commentsSettings.customers') }]
        : []),
    ];
  });
  /** The choice applies only while Customers is on, and customers sign in only with the customer area (issue 3063). */
  protected readonly audienceHint = computed((): string | undefined => {
    this.language();
    if (!this.preferences().customersOnly) return undefined;
    if (!this.modules.active('customers')) {
      return this.text.translate('admin.commentsSettings.audienceStored');
    }
    return this.modules.active('customer_account')
      ? undefined
      : this.text.translate('admin.commentsSettings.audienceNoArea');
  });

  protected change(key: keyof CommentPreferences, value: boolean): void {
    if (!this.readonly()) this.preferences.update(row => ({ ...row, [key]: value }));
  }
}

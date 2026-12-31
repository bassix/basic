import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormField } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { ModuleState } from '@basic/api';
import {
  Alert,
  Badge,
  Button,
  ErrorState,
  FormatDate,
  FormFieldWrapper,
  injectLocale,
  Link,
  Select,
  Skeleton,
  Textarea,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { type AdminComment, type CommentAction } from '@basic/contexts/comments/api';
import { RecordCustomer } from '@basic/contexts/customers/record-customer';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { type CommentActions } from '../comment-actions';
import { COMMENT_TONES, canReplyToComment, commentActionKey } from '../comment-data';
import { type CommentReply } from '../comment-reply';

@Component({
  selector: 'bx-admin-comment-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RecordCustomer,
    RouterLink,
    AdminPageActions,
    Alert,
    Badge,
    Button,
    ErrorState,
    FormField,
    FormFieldWrapper,
    FormatDate,
    Link,
    Select,
    Skeleton,
    Textarea,
    TranslocoPipe,
  ],
  templateUrl: './admin-comment-detail.html',
  styleUrl: './admin-comment-detail.scss',
})
export class AdminCommentDetail {
  public readonly loading = input(false);
  public readonly failed = input(false);
  public readonly current = input<AdminComment>();
  public readonly thread = input<readonly AdminComment[]>([]);
  public readonly actions = input.required<CommentActions>();
  public readonly reply = input.required<CommentReply>();
  public readonly back = output<void>();
  public readonly post = output<string>();
  public readonly retry = output<void>();
  protected readonly session = inject(AdminSession);
  private readonly modules = inject(ModuleState);
  private readonly text = inject(TranslocoService);
  private readonly language = toSignal(this.text.langChanges$);
  private readonly locale = injectLocale();
  protected readonly tones = COMMENT_TONES;
  protected readonly publishAs = computed(() =>
    (this.session.me()?.displayName?.trim() ? ['site', 'own'] : ['site']).map(value => ({
      value,
      label: this.t('as.' + value),
    })),
  );

  protected t(key: string): string {
    this.language();
    return this.text.translate(
      key === 'status.trash' ? 'admin.trash.label' : 'admin.comments.' + key,
    );
  }

  protected actionKey(action: CommentAction): string {
    return commentActionKey(action);
  }

  protected languageName(locale: string): string {
    return new Intl.DisplayNames([this.locale()], { type: 'language' }).of(locale) ?? locale;
  }

  protected canReply(row: AdminComment): boolean {
    return canReplyToComment(
      row,
      this.session.can('comments.moderate'),
      this.modules.active('comments'),
    );
  }
}

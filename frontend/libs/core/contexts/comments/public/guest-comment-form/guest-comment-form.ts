import { NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  PLATFORM_ID,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  Alert,
  Button,
  FormFieldWrapper,
  Input,
  RateLimitNotice,
  Skeleton,
  Textarea,
  injectLocale,
} from '@basic/components';
import { COMMENT_LIMITS } from '@basic/contexts/comments/api';
import { LEGAL_SLUGS, pageSegments } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';

import { signInAddress } from '../../../../templates/public-shell/account-addresses';
import { CommentDraft, type CommentField } from '../comment-draft';

/** SSR carries labelled placeholders, never writable controls or a token. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-guest-comment-form',
  imports: [
    Alert,
    Button,
    FormFieldWrapper,
    Input,
    NgTemplateOutlet,
    RateLimitNotice,
    RouterLink,
    Skeleton,
    Textarea,
    TranslocoPipe,
  ],
  templateUrl: './guest-comment-form.html',
  styleUrl: './guest-comment-form.scss',
})
export class GuestCommentForm {
  public readonly post = input.required<string>();
  public readonly parent = input<string>();
  public readonly customers = input(false);
  public readonly customer = input(false);
  public readonly customerName = input<string | null>(null);
  public readonly sessionEnded = output<void>();
  public readonly ready = input(false);
  protected readonly draft = inject(CommentDraft);
  private readonly rendered = signal(false);
  protected readonly hydrated = computed(() => this.rendered() && this.ready());
  protected readonly locale = injectLocale();
  protected readonly limits = COMMENT_LIMITS;
  protected readonly privacy = computed(() => [
    '/',
    this.locale(),
    LEGAL_SLUGS.privacy[this.locale()],
  ]);
  protected readonly login = computed(() => signInAddress(this.locale()));
  protected readonly accountDetails = computed(() => [
    '/',
    this.locale(),
    ...pageSegments('account/profile', this.locale()),
  ]);
  protected readonly namedCustomer = computed(
    () => this.hydrated() && this.customer() && this.customerName() !== null,
  );
  protected readonly busy = computed(() => this.draft.outcome() === 'sending');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly texts = inject(TranslocoService);
  private readonly focusRequest = signal(0);
  private readonly focusFirst = signal(false);

  constructor() {
    afterNextRender(() => {
      if (this.browser) this.rendered.set(true);
    });
    afterRenderEffect(() => {
      if (this.hydrated()) this.draft.start();
      this.focusRequest();
      if (this.draft.outcome() === 'done') this.focus('.success');
      else if (Object.keys(this.draft.errors()).length > 0) this.focus('[aria-invalid="true"]');
      else if (this.focusFirst() && this.hydrated()) {
        this.focus('input[name="name"], textarea');
        this.focusFirst.set(false);
      }
    });
  }

  protected error(field: CommentField): string | undefined {
    const code = this.draft.errors()[field];
    if (!code) return undefined;
    const known = ['required', 'too_short', 'too_long', 'email'].includes(code) ? code : 'invalid';
    const key = field === 'email' && known === 'invalid' ? 'email' : known;
    return this.texts.translate(`comments.error.${key}`, COMMENT_LIMITS[field]);
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    await this.draft.send(
      { post: this.post(), locale: this.locale(), parent: this.parent() },
      this.customer() ? { name: this.customerName() } : undefined,
    );
    if (this.draft.outcome() === 'session') this.sessionEnded.emit();
    this.focusRequest.update(value => value + 1);
  }

  protected honeypot(event: Event): void {
    this.draft.update('hp', (event.target as HTMLInputElement).value);
  }

  protected another(): void {
    this.draft.reset();
    this.focusFirst.set(true);
  }

  private focus(selector: string): void {
    const element = this.host.nativeElement.querySelector<HTMLElement>(selector);
    (element?.querySelector<HTMLElement>('input, textarea') ?? element)?.focus();
  }
}

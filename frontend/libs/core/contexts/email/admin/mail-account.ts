import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  disabled,
  email,
  type FieldState,
  type FieldTree,
  FormField,
  form,
  maxLength,
  pattern,
  readonly,
  required,
  submit,
  type ValidationError,
  validate,
} from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import {
  type MailAccount,
  MailAccountApi,
  type MailAccountUpdate,
  type MailEndpointUpdate,
  type MailRuntime,
  type MailTestStatus,
  type MailVerificationResult,
  type MailVerificationStage,
  toApiError,
} from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Button,
  Checkbox,
  Dialog,
  FormFieldWrapper,
  Input,
  SectionFooter,
  Select,
  type SelectOption,
  type SettingsSection,
  Skeleton,
  Textarea,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { KNOWN_LOCALES, LANGUAGE_NAMES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  catchError,
  EMPTY,
  finalize,
  firstValueFrom,
  switchMap,
  take,
  takeWhile,
  timer,
} from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { MailClipboard } from './mail-clipboard';

interface EndpointDraft {
  host: string;
  port: string;
  encryption: 'tls' | 'starttls' | 'none';
  username: string;
  password: string;
  clear: boolean;
  hasPassword: boolean;
  verified: boolean;
  activated?: boolean;
  folderChoices?: readonly string[];
}
interface Draft {
  version: number;
  label: string;
  fromName: string;
  replyMode: 'allowed' | 'closed';
  copyMode: 'none' | 'provider' | 'imap';
  sentFolder: string;
  paused: boolean;
  signature: Record<string, string>;
  smtp: EndpointDraft;
  imap: EndpointDraft;
}
interface TestMailDraft {
  recipient: string;
}
interface TestKey {
  readonly id: string;
  readonly version: number;
  readonly recipient: string;
}
const blankEndpoint = (port: string, encryption: EndpointDraft['encryption']): EndpointDraft => ({
  host: '',
  port,
  encryption,
  username: '',
  password: '',
  clear: false,
  hasPassword: false,
  verified: false,
});
const endpointDraft = (value: MailAccount['smtp']): EndpointDraft => ({
  host: value.host,
  port: String(value.port),
  encryption: value.encryption,
  username: value.username,
  password: '',
  clear: false,
  hasPassword: value.hasPassword,
  verified: value.verified,
  activated: value.activated,
  folderChoices: value.folderChoices,
});
const initial: Draft = {
  version: 0,
  label: '',
  fromName: '',
  replyMode: 'allowed',
  copyMode: 'none',
  sentFolder: '',
  paused: false,
  signature: {},
  smtp: blankEndpoint('587', 'starttls'),
  imap: blankEndpoint('993', 'tls'),
};
const accountSections = {
  account: ['label', 'fromName'],
  smtp: ['smtp'],
  imap: ['imap'],
  policy: ['replyMode', 'paused'],
  signature: ['signature'],
  copy: ['copyMode', 'sentFolder'],
} as const;
type AccountSection = keyof typeof accountSections;
function mergeSection(base: Draft, source: Draft, section: AccountSection): Draft {
  const next = { ...base };
  for (const key of accountSections[section]) Object.assign(next, { [key]: source[key] });
  return next;
}
const snapshot = (draft: Draft): string => JSON.stringify(draft);
const VERIFY_ERRORS = new Set([
  'invalid_configuration',
  'credentials_unavailable',
  'connect_failed',
  'ehlo_failed',
  'tls_failed',
  'auth_failed',
  'rset_failed',
  'stale_version',
]);
const COPY_LABELS = {
  none: 'mail.copyNone',
  provider: 'mail.copyProvider',
  imap: 'mail.copyImap',
} as const;
const TEST_TERMINAL = new Set<MailTestStatus>(['accepted', 'failed', 'cancelled']);

const IMAP_ERRORS: Readonly<Record<string, string>> = {
  stale_version: 'mail.imapConflict',
  mail_server_silent: 'mail.imapSilent',
  mail_time_limit_unavailable: 'mail.imapNoTimeLimit',
  mail_starttls_unsupported: 'mail.imapStarttls',
  sent_folder_unavailable: 'mail.imapNoSentFolder',
};

/** The sections Sender account and Incoming mail of E-mail › Settings (`EmailSettingsPage`). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminSaveRecovery,
    Alert,
    Button,
    Checkbox,
    Dialog,
    FormField,
    FormFieldWrapper,
    Input,
    NgTemplateOutlet,
    RouterLink,
    Select,
    Skeleton,
    SectionFooter,
    Textarea,
    TranslocoPipe,
  ],
  selector: 'bx-admin-mail-account',
  styleUrl: './mail-account.scss',
  templateUrl: './mail-account.html',
})
export class AdminMailAccount {
  protected readonly saveFailure = new AdminSaveFailure();
  private readonly api = inject(MailAccountApi);
  private readonly session = inject(AdminSession);
  protected readonly canWrite = this.session.can('mail.accounts.write');
  protected readonly readsOwner = this.session.can('operator.read');
  public readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly saving = signal(false);
  protected readonly failure = signal<'save' | 'conflict' | null>(null);
  protected readonly runtime = signal<MailRuntime | null>(null);
  protected readonly leaving = signal(false);
  protected readonly draft = signal<Draft>(initial);
  protected readonly stored = signal<Record<'smtp' | 'imap', string | null>>({
    smtp: null,
    imap: null,
  });
  protected readonly clipboard = new MailClipboard();
  public readonly dirty = computed(
    () => this.state() === 'ready' && snapshot(this.draft()) !== snapshot(this.saved()),
  );
  protected readonly encryption: SelectOption[] = ['tls', 'starttls', 'none'].map(value => ({
    value,
    label: value.toUpperCase(),
  }));
  protected readonly imapStarttls = computed(() => this.saved().imap.encryption === 'starttls');
  protected readonly imapEncryption = computed((): SelectOption[] =>
    this.imapStarttls()
      ? this.encryption
      : this.encryption.filter(option => option.value !== 'starttls'),
  );
  protected readonly copyModes = computed((): SelectOption[] => {
    this.lang();
    return (['none', 'provider', 'imap'] as const).map(value => ({
      value,
      label: this.transloco.translate<string>(COPY_LABELS[value]),
    }));
  });
  protected readonly sentFolders = computed((): SelectOption[] =>
    this.imapFolders().map(value => ({ value, label: value })),
  );
  protected readonly locales = KNOWN_LOCALES;
  protected readonly languageNames = LANGUAGE_NAMES;
  protected readonly channels = ['smtp', 'imap'] as const;
  protected readonly canEdit = computed(
    () =>
      this.canWrite &&
      !this.saving() &&
      !this.verifying() &&
      !this.imapVerifying() &&
      !this.testPosting() &&
      !this.testPolling(),
  );
  protected readonly verifying = signal(false);
  protected readonly imapVerifying = signal(false);
  protected readonly imapFolders = signal<readonly string[]>([]);
  protected readonly imapError = signal<string | null>(null);
  /** Names of PHP extensions or functions, for whoever runs the server. */
  protected readonly imapMissing = signal<readonly string[]>([]);
  protected readonly imapErrorKey = computed(
    () => IMAP_ERRORS[this.imapError() ?? ''] ?? 'mail.imapFailed',
  );
  /** Also without filing through IMAP when a check just asked for the folder. */
  protected readonly choosesSentFolder = computed(
    () => this.draft().copyMode === 'imap' || this.imapError() === 'sent_folder_unavailable',
  );
  protected readonly imapCanAppend = signal<boolean | null>(null);
  protected readonly verification = signal<MailVerificationResult | null>(null);
  protected readonly verificationError = signal<string | null>(null);
  protected readonly recipientsState = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly testRecipients = signal<SelectOption[]>([]);
  protected readonly testDraft = signal<TestMailDraft>({ recipient: '' });
  protected readonly testForm = form(this.testDraft, path => {
    disabled(path.recipient, () => !this.canTest() || this.testPosting() || this.testPolling());
    required(path.recipient);
    email(path.recipient);
    maxLength(path.recipient, 254);
  });
  protected readonly testPosting = signal(false);
  protected readonly testKey = signal<TestKey | null>(null);
  protected readonly testStatus = signal<MailTestStatus>(null);
  protected readonly testPolling = signal(false);
  protected readonly testError = signal<
    'uncertain' | 'status' | 'timeout' | 'conflict' | 'rejected' | null
  >(null);
  protected readonly testIntentId = signal<string | null>(null);
  protected readonly canVerify = computed(
    () =>
      this.canWrite &&
      !this.dirty() &&
      !this.saving() &&
      !this.verifying() &&
      !this.imapVerifying() &&
      !this.testPosting() &&
      !this.testPolling(),
  );
  protected readonly canTest = computed(() => {
    const smtp = this.draft().smtp;
    return (
      this.canVerify() &&
      smtp.verified &&
      smtp.activated === true &&
      this.recipientsState() === 'ready' &&
      this.testRecipients().length > 0
    );
  });
  protected readonly form = form(this.draft, path => {
    readonly(path, () => !this.canEdit());
    required(path.label);
    maxLength(path.label, 100);
    maxLength(path.fromName, 200);
    required(path.smtp.host);
    maxLength(path.smtp.password, 4096);
    maxLength(path.imap.password, 4096);
    for (const channel of this.channels) {
      required(path[channel].port);
      pattern(path[channel].port, /^[0-9]+$/);
      validate(path[channel].port, ({ value }) => {
        const port = Number(value());
        return value() !== '' && (port < 1 || port > 65535) ? { kind: 'invalid' } : undefined;
      });
    }
  });
  private readonly transloco = inject(TranslocoService);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly saved = signal(initial);
  protected readonly active = signal<AccountSection | undefined>(undefined);
  protected count(section: AccountSection): number {
    if (section === 'signature')
      return this.locales.filter(
        locale => this.saved().signature[locale] !== this.draft().signature[locale],
      ).length;
    if (section === 'smtp' || section === 'imap') {
      const original = this.saved()[section];
      return (Object.keys(original) as (keyof EndpointDraft)[]).filter(
        key => original[key] !== this.draft()[section][key],
      ).length;
    }
    return accountSections[section].reduce<number>(
      (n, key) =>
        n + Number(JSON.stringify(this.saved()[key]) !== JSON.stringify(this.draft()[key])),
      0,
    );
  }
  public shortcut(event: KeyboardEvent): void {
    if (
      event.defaultPrevented ||
      !(event.ctrlKey || event.metaKey) ||
      event.key.toLowerCase() !== 's'
    )
      return;
    event.preventDefault();
    if (!this.canEdit() || this.document.querySelector('dialog[open]')) return;
    const focused = (event.target as HTMLElement)
      ?.closest?.('section')
      ?.getAttribute('aria-labelledby');
    const dirty = (Object.keys(accountSections) as AccountSection[]).filter(
      section => this.count(section) > 0,
    );
    const target = dirty.find(section => 'mail-' + section === focused) ?? dirty[0];
    if (target) void this.submit(event, target);
  }
  protected discard(section: AccountSection): void {
    this.draft.update(current => mergeSection(current, this.saved(), section));
    this.failure.set(null);
    this.saveFailure.clear();
  }
  public readonly sections = computed((): SettingsSection[] => {
    this.lang();
    const t = (key: string): string => this.transloco.translate<string>(key);
    const card = (id: string, title: string, changes = 0): SettingsSection => ({
      id,
      title: t(title),
      changes,
    });
    const sender = t('admin.communication.sender');
    const incoming = t('admin.communication.incoming');
    return [
      ...[
        card('mail-account', 'admin.communication.account', this.count('account')),
        card('mail-smtp', 'admin.communication.smtp', this.count('smtp')),
        card('smtp-verification', 'admin.communication.verification'),
        ...(this.canWrite ? [card('test-mail', 'admin.communication.testMail')] : []),
        card('mail-policy', 'mail.policy', this.count('policy')),
        card('mail-signature', 'mail.signature', this.count('signature')),
      ].map(section => ({ ...section, group: sender })),
      ...[
        card('mail-imap', 'admin.communication.imap', this.count('imap')),
        card('imap-verification', 'mail.imapVerification'),
        card('mail-copy', 'mail.copyMode', this.count('copy')),
      ].map(section => ({ ...section, group: incoming })),
    ];
  });

  private decide: ((leave: boolean) => void) | null = null;

  constructor() {
    effect(() => {
      const draft = this.draft();
      for (const channel of this.channels) {
        if (draft[channel].password !== '' && draft[channel].clear) {
          this.draft.update(current => ({
            ...current,
            [channel]: { ...current[channel], clear: false },
          }));
        }
      }
    });
    this.load();
  }
  protected load(): void {
    this.state.set('loading');
    this.api.get().subscribe({
      next: account => {
        this.stored.set({
          smtp: account.smtp.password ?? null,
          imap: account.imap.password ?? null,
        });
        this.adopt(account);
        if (this.canWrite) this.loadTestRecipients();
      },
      error: () => this.state.set('failed'),
    });
  }
  protected loadTestRecipients(): void {
    if (!this.canWrite) return;
    this.recipientsState.set('loading');
    this.api.testRecipients().subscribe({
      next: ({ items }) => {
        const options = [...new Set(items)].map(value => ({ value, label: value }));
        this.testRecipients.set(options);
        const current = this.testDraft().recipient;
        this.testDraft.set({
          recipient: options.some(option => option.value === current)
            ? current
            : (options[0]?.value ?? ''),
        });
        this.recipientsState.set('ready');
      },
      error: () => {
        this.testRecipients.set([]);
        this.recipientsState.set('failed');
      },
    });
  }
  private adopt(account: MailAccount): void {
    this.runtime.set(account.runtime);
    this.imapFolders.set([]);
    this.imapCanAppend.set(null);
    this.draft.set({
      version: account.version,
      label: account.label,
      fromName: account.fromName,
      replyMode: account.replyMode ?? 'allowed',
      copyMode: account.copyMode ?? 'none',
      sentFolder: account.sentFolder ?? '',
      paused: account.paused ?? false,
      signature: { ...(account.signature ?? {}) },
      smtp: endpointDraft(account.smtp),
      imap: endpointDraft(account.imap),
    });
    this.saved.set(this.draft());
    this.failure.set(null);
    this.verification.set(null);
    this.verificationError.set(null);
    if (this.testError() === 'conflict') {
      this.testError.set(null);
      this.testStatus.set(null);
      this.testIntentId.set(null);
    }
    this.form().reset();
    this.state.set('ready');
  }
  protected error(field: FieldState<unknown>): string | undefined {
    const [item] = field.errors();
    if (!field.touched() || item === undefined) return undefined;
    this.lang();
    const code =
      item.kind === 'maxLength'
        ? 'too_long'
        : item.kind === 'server'
          ? (item.message ?? 'invalid')
          : item.kind;
    if (code === 'unsupported') return this.transloco.translate('mail.imapStarttls');
    const key = code === 'required' ? 'required' : code === 'too_long' ? 'too_long' : 'invalid';
    return this.transloco.translate(`admin.settings.error.${key}`);
  }
  protected options(which: 'smtp' | 'imap'): SelectOption[] {
    return which === 'imap' ? this.imapEncryption() : this.encryption;
  }
  protected verifySmtp(): void {
    if (!this.canVerify()) return;
    this.verifying.set(true);
    this.verification.set(null);
    this.verificationError.set(null);
    adminMutation(this.api.verifySmtp(this.draft().version), 'outcome')
      .pipe(finalize(() => this.verifying.set(false)))
      .subscribe({
        next: result => {
          this.adopt(result.account);
          this.verification.set(result);
          this.verificationError.set(result.errorCode);
        },
        error: error => {
          const failure = toApiError(error);
          this.verificationError.set(
            failure.code === 'stale_version' ? 'stale_version' : 'verification_failed',
          );
        },
      });
  }
  protected verifyImap(): void {
    if (!this.canVerify()) return;
    this.imapVerifying.set(true);
    this.imapError.set(null);
    this.imapMissing.set([]);
    adminMutation(this.api.verifyImap(this.draft().version), 'outcome')
      .pipe(finalize(() => this.imapVerifying.set(false)))
      .subscribe({
        next: result => {
          this.adopt(result.account);
          this.imapFolders.set(result.folders);
          this.imapCanAppend.set(result.canAppend);
          this.imapError.set(result.errorCode);
          this.imapMissing.set(result.missing ?? []);
          const detected = result.detectedSent;
          if (result.verified && !this.draft().sentFolder && detected) {
            this.draft.update(current => ({ ...current, sentFolder: detected }));
          }
        },
        error: error => {
          this.imapError.set(
            toApiError(error).status === 409 ? 'stale_version' : 'verification_failed',
          );
        },
      });
  }
  protected verificationErrorKey(): string {
    const code = this.verificationError();
    return code !== null && VERIFY_ERRORS.has(code)
      ? `admin.communication.verifyErrors.${code}`
      : 'admin.communication.verifyErrors.verification_failed';
  }
  protected stageKey(stage: MailVerificationStage): string {
    return `admin.communication.stages.${stage.name}.${stage.status}`;
  }
  protected testStatusKey(): string {
    return `admin.communication.testStatus.${this.testStatus() ?? 'unknown'}`;
  }
  protected requestPending(): boolean {
    return (
      this.saving() ||
      this.verifying() ||
      this.imapVerifying() ||
      this.testPosting() ||
      this.testPolling()
    );
  }
  protected async sendTestMail(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canTest() || this.testPosting() || this.testPolling()) return;
    this.testError.set(null);
    if (!this.validRecipient()) {
      await submit(this.testForm, { action: () => Promise.resolve([]), ignoreValidators: 'all' });
      return;
    }
    this.testPosting.set(true);
    try {
      await submit(this.testForm, { action: () => this.postTest(false) });
    } finally {
      this.testPosting.set(false);
    }
  }
  protected async retryTestMail(): Promise<void> {
    const key = this.testKey();
    if (!this.keyMatchesDraft(key) || this.testPosting() || this.testPolling()) return;
    this.testPosting.set(true);
    this.testError.set(null);
    try {
      await this.postTest(true);
    } finally {
      this.testPosting.set(false);
    }
  }
  protected keyMatchesDraft(key: TestKey | null): key is TestKey {
    return (
      key !== null &&
      key.version === this.draft().version &&
      key.recipient === this.testDraft().recipient.trim()
    );
  }
  private async postTest(
    reuse: boolean,
  ): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const recipient = this.testDraft().recipient.trim();
    const version = this.draft().version;
    if (!this.validRecipient() || this.testForm().invalid()) return undefined;
    let key = reuse && this.keyMatchesDraft(this.testKey()) ? this.testKey() : null;
    if (key === null) {
      const id = this.document.defaultView?.crypto.randomUUID();
      if (id === undefined) {
        this.testError.set('uncertain');
        return undefined;
      }
      key = { id, version, recipient };
      this.testKey.set(key);
      this.testStatus.set(null);
      this.testIntentId.set(null);
    }
    try {
      const queued = await firstValueFrom(adminMutation(this.api.sendTestMail(key), 'outcome'));
      this.testIntentId.set(queued.intentId);
      this.testStatus.set(queued.status);
      this.testError.set(null);
      this.pollTest(key.id);
    } catch (error: unknown) {
      const failure = toApiError(error);
      this.testError.set(
        failure.status === 409
          ? 'conflict'
          : failure.status >= 400 && failure.status < 500
            ? 'rejected'
            : 'uncertain',
      );
    }
    return undefined;
  }
  private validRecipient(): boolean {
    const value = this.testDraft().recipient.trim();
    return (
      value.length <= 254 &&
      this.testRecipients().some(option => option.value === value) &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    );
  }
  protected refreshTestStatus(): void {
    const key = this.testKey();
    if (key !== null && !this.testPolling()) this.pollTest(key.id);
  }
  private pollTest(id: string): void {
    this.testPolling.set(true);
    this.testError.set(null);
    let terminal = false;
    timer(0, 1000)
      .pipe(
        take(15),
        switchMap(() => this.api.testMailStatus(id)),
        takeWhile(({ status }) => {
          terminal = TEST_TERMINAL.has(status);
          return !terminal;
        }, true),
        takeUntilDestroyed(this.destroyRef),
        catchError(() => {
          this.testError.set('status');
          this.testPolling.set(false);
          return EMPTY;
        }),
      )
      .subscribe({
        next: ({ status }) => this.testStatus.set(status ?? 'unknown'),
        complete: () => {
          this.testPolling.set(false);
          if (!terminal && this.testError() === null) this.testError.set('timeout');
        },
      });
  }
  protected async submit(event: Event, section?: AccountSection): Promise<void> {
    event.preventDefault();
    if (!this.canWrite || this.saving()) return;
    this.saveFailure.clear();
    this.failure.set(null);
    this.active.set(section);
    const draft = section ? mergeSection(this.saved(), this.draft(), section) : this.draft();
    if (!this.validDraft(draft)) {
      await submit(this.form, { action: () => Promise.resolve([]), ignoreValidators: 'all' });
      return;
    }
    try {
      await submit(this.form, {
        ...(section ? { ignoreValidators: 'all' as const } : {}),
        action: () => {
          this.saving.set(true);
          return this.send(draft, section);
        },
      });
    } finally {
      this.saving.set(false);
    }
  }
  private async send(
    d: Draft,
    section?: AccountSection,
  ): Promise<ValidationError.WithOptionalFieldTree[] | undefined> {
    const endpoint = (e: EndpointDraft): MailEndpointUpdate => ({
      host: e.host.trim(),
      port: Number(e.port),
      encryption: e.encryption,
      username: e.username.trim(),
      ...(e.clear ? { password: '' } : e.password !== '' ? { password: e.password } : {}),
    });
    const body: MailAccountUpdate = {
      version: d.version,
      label: d.label.trim(),
      fromName: d.fromName.trim(),
      replyMode: d.replyMode,
      copyMode: d.copyMode,
      sentFolder: d.sentFolder.trim(),
      paused: d.paused,
      signature: Object.fromEntries(
        Object.entries(d.signature).map(([locale, value]) => [locale, value.trim()]),
      ),
      smtp: endpoint(d.smtp),
      imap: endpoint(d.imap),
    };
    try {
      const account = await firstValueFrom(
        adminMutation(this.api.save(body), {
          failure: this.saveFailure,
          retry: () => this.submit(new Event('submit'), section),
        }),
      );
      // PUT and verification responses deliberately contain only password presence.
      this.stored.update(previous => ({
        smtp: account.smtp.hasPassword ? (body.smtp.password ?? previous.smtp) : null,
        imap: account.imap.hasPassword ? (body.imap.password ?? previous.imap) : null,
      }));
      this.clipboard.failed.set(null);
      const pending = this.draft();
      this.adopt(account);
      if (section) {
        for (const key of Object.keys(accountSections) as AccountSection[]) {
          if (
            key !== section &&
            accountSections[key].some(
              field => JSON.stringify(pending[field]) !== JSON.stringify(d[field]),
            )
          )
            this.draft.update(current => mergeSection(current, pending, key));
        }
      }
      return undefined;
    } catch (error: unknown) {
      if (this.saveFailure.capture(error, () => this.submit(new Event('submit'), section))) return;
      const failure = toApiError(error);
      this.failure.set(
        failure.status === 409
          ? 'conflict'
          : failure.status === 422 && failure.violations.length > 0
            ? null
            : 'save',
      );
      if (failure.status !== 422 || failure.violations.length === 0) return undefined;
      return failure.violations.map(({ field, code }) => ({
        kind: 'server',
        message: code,
        fieldTree: this.target(field),
      }));
    }
  }
  private validDraft(draft: Draft): boolean {
    const validPort = (value: string): boolean =>
      /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535;
    return (
      draft.label.trim().length > 0 &&
      [...draft.label].length <= 100 &&
      [...draft.fromName].length <= 200 &&
      [...draft.sentFolder].length <= 255 &&
      !/[\r\n\0]/.test(draft.sentFolder) &&
      Object.values(draft.signature).every(value => [...value].length <= 2000) &&
      draft.smtp.host.trim() !== '' &&
      validPort(draft.smtp.port) &&
      validPort(draft.imap.port) &&
      [...draft.smtp.password].length <= 4096 &&
      [...draft.imap.password].length <= 4096
    );
  }
  private target(path: string): FieldTree<unknown> {
    let node = this.form as unknown as FieldTree<unknown>;
    for (const segment of path.split('.')) {
      const next = (node as unknown as Record<string, unknown>)[segment];
      if (typeof next !== 'function') break;
      node = next as FieldTree<unknown>;
    }
    return node;
  }
  protected clearPassword(which: 'smtp' | 'imap'): void {
    if (!this.canEdit()) return;
    this.form[which].clear().value.set(!this.draft()[which].clear);
  }
  protected copyValue(key: 'copyMode' | 'sentFolder', value: string): void {
    this.draft.update(current => ({ ...current, [key]: value }));
  }
  protected replyClosed(closed: boolean): void {
    this.draft.update(current => ({ ...current, replyMode: closed ? 'closed' : 'allowed' }));
  }
  protected paused(paused: boolean): void {
    this.draft.update(current => ({ ...current, paused }));
  }
  protected signatureValue(locale: string, value: string): void {
    this.draft.update(current => ({
      ...current,
      signature: { ...current.signature, [locale]: value },
    }));
  }
  public canLeave(): boolean | Promise<boolean> {
    if (!this.dirty()) return true;
    this.leaving.set(true);
    return new Promise(resolve => (this.decide = resolve));
  }
  protected answer(leave: boolean): void {
    this.decide?.(leave);
    this.decide = null;
    this.leaving.set(false);
  }
  public unload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }
}

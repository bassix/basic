import { DOCUMENT, isPlatformBrowser, NgTemplateOutlet } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  effect,
  inject,
  PLATFORM_ID,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ModuleState, SiteApi, toApiError } from '@basic/api';
import {
  AdminSaveRecovery,
  Alert,
  Badge,
  type BadgeTone,
  Button,
  ButtonGroup,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorState,
  FormFieldWrapper,
  Input,
  MailPreview,
  Progress,
  RadioGroup,
  RateLimitNotice,
  Select,
  Skeleton,
  Tab,
  Tabs,
  ToastService,
} from '@basic/components';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { insertBodyBlock, insertBodyText } from '@basic/contexts/content/body-blocks';
import { failureReason } from '@basic/contexts/email';
import {
  type MediaAsset,
  mediaDocumentLink,
  mediaLabel,
  MediaPicker,
  mediaSelectionText,
} from '@basic/contexts/media';
import {
  type CampaignAudience,
  type CampaignContent,
  type CampaignDetail,
  type CampaignNameVariant,
  type CampaignPreview,
  type CampaignVersion,
  NewsletterCampaignsApi,
  NewsletterListsApi,
} from '@basic/contexts/newsletter/api';
import { MarkdownEditor } from '@basic/contexts/website/admin/legal';
import { AdminPageActions } from '@basic/features/admin-layout/admin-page-label';
import { editorLanguage, LANGUAGE_NAMES, type Locale, SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { catchError, firstValueFrom, of, switchMap, timer } from 'rxjs';

import {
  AdminSaveFailure,
  adminMutation,
} from '../../../features/admin-layout/admin-save-recovery/admin-save-failure';

import { campaignProblemOf } from './campaign-problems';
import { CampaignRecipients } from './campaign-recipients/campaign-recipients';
import { zonedIso } from './campaign-time';
import { CAMPAIGN_STATE_TONES } from './newsletter-campaigns';

/** The address segment of a campaign that does not exist yet. */
export const NEW_CAMPAIGN = 'new';
/** The longest label of a document link, in characters; the server holds the same number. */
export const DOCUMENT_LABEL_LIMIT = 500;
/** The outcome of a test mail is asked again every two seconds, for at most two minutes (issue 1796). */
const TEST_POLL_MS = 2000;
const TEST_POLLS = 60;

const EMPTY: CampaignVersion = { subject: '', preheader: '', body: '' };

type Busy = 'save' | 'test' | 'audience' | 'schedule' | 'control';

/**
 * One campaign (R-30-30 to R-30-36): the text per language in the Markdown editor of the pages, the sandboxed preview
 * of the real mail, the test send, and for administrators the schedule with the confirmed recipient count, pause,
 * resume, cancel and the sending log. A campaign that is sending, paused, sent or cancelled is read-only; editing a
 * scheduled one unschedules it (the page says so). Editorial staff draft, preview and test; the server refuses the rest
 * and the page does not offer it.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:beforeunload)': 'unload($event)',
    '(compositionstart)': 'composing.set(true)',
    '(compositionend)': 'composing.set(false)',
    '(document:visibilitychange)': 'visible.set(document.visibilityState !== "hidden")',
  },
  imports: [
    AdminPageActions,
    AdminSaveRecovery,
    Alert,
    Badge,
    Button,
    ButtonGroup,
    Checkbox,
    CampaignRecipients,
    Dialog,
    ErrorState,
    EmptyState,
    FormFieldWrapper,
    Input,
    MailPreview,
    MarkdownEditor,
    NgTemplateOutlet,
    MediaPicker,
    Progress,
    RadioGroup,
    RateLimitNotice,
    RouterLink,
    Select,
    Skeleton,
    Tab,
    Tabs,
    TranslocoPipe,
  ],
  selector: 'bx-admin-newsletter-campaign-editor',
  styleUrl: './newsletter-campaign-editor.scss',
  templateUrl: './newsletter-campaign-editor.html',
})
export class AdminNewsletterCampaignEditor {
  protected readonly saveFailure = new AdminSaveFailure();
  private readonly api = inject(NewsletterCampaignsApi);
  private readonly listsApi = inject(NewsletterListsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly root = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly lang = toSignal(this.transloco.langChanges$);
  private readonly site = toSignal(
    inject(SiteApi)
      .get()
      .pipe(catchError(() => of(null))),
    {
      initialValue: null,
    },
  );
  protected readonly session = inject(AdminSession);
  protected readonly locales = SUPPORTED_LOCALES;
  protected readonly names = LANGUAGE_NAMES;
  protected readonly params = toSignal(this.route.paramMap, {
    requireSync: true,
  });
  protected readonly backQuery = toSignal(this.route.queryParams, {
    requireSync: true,
  });
  protected readonly id = computed(() => this.params().get('id') ?? NEW_CAMPAIGN);
  protected readonly isNew = computed(() => this.id() === NEW_CAMPAIGN);
  protected readonly detail = rxResource({
    params: () => (this.isNew() ? undefined : this.id()),
    stream: ({ params }) => this.api.get(params),
  });
  /** The saved state the form started from; the form is dirty when it differs. */
  protected readonly saved = signal<CampaignDetail | null>(null);
  protected readonly name = signal('');
  /** The target (R-30-21): the ticked lists and the saved segment; empty means every confirmed subscriber. */
  protected readonly targetLists = signal<readonly string[]>([]);
  protected readonly segmentId = signal('');
  protected readonly audiences = rxResource({
    params: () =>
      this.session.can('newsletter.subscribers.read') &&
      this.session.can('newsletter.campaigns.send')
        ? true
        : undefined,
    stream: () => this.listsApi.overview(),
  });
  /** The lists overview, or nothing while it is loading or failed: reading a failed resource throws. */
  protected readonly audienceData = computed(() =>
    this.audiences.hasValue() ? this.audiences.value() : undefined,
  );
  protected readonly modules = inject(ModuleState);
  protected readonly inspectionOpen = signal(false);
  protected readonly inspectionSending = signal<'' | 'failed'>('');
  private readonly inspection = viewChild.required(CampaignRecipients);
  private inspectionOpener: HTMLElement | null = null;
  protected readonly canInspect = computed(
    () => this.modules.active('newsletter') && this.session.can('newsletter.campaigns.send'),
  );
  protected readonly inspectionAggregate = computed(
    () => this.saved()?.counters ?? { selected: 0, accepted: 0, failed: 0, skipped: 0 },
  );
  protected readonly content = signal<CampaignContent>({});
  protected readonly active = signal<Locale>(SUPPORTED_LOCALES[editorLanguage()] ?? 'en');
  protected readonly busy = signal<Busy | null>(null);
  protected readonly problem = signal<string | null>(null);
  protected readonly previewing = signal(false);
  protected readonly preview = signal<CampaignPreview | null>(null);
  protected readonly document = inject(DOCUMENT);
  protected readonly visible = signal(
    isPlatformBrowser(inject(PLATFORM_ID)) && this.document.visibilityState !== 'hidden',
  );
  protected readonly composing = signal(false);
  protected readonly updating = signal(false);
  protected readonly previewProblem = signal<string | null>(null);
  protected readonly previewRetry = signal(0);
  protected readonly nameVariants = ['sample', 'none'] as const;
  protected readonly previewNameVariant = signal<CampaignNameVariant>('sample');
  protected readonly testNameVariant = signal<CampaignNameVariant>('sample');
  protected readonly scheme = signal<'light' | 'dark'>('light');
  protected readonly schemes = ['light', 'dark'] as const;
  protected readonly previewWidth = signal<'narrow' | 'wide'>('narrow');
  protected readonly widths = ['narrow', 'wide'] as const;
  protected readonly choosingImage = signal(false);
  protected readonly choosingDocument = signal(false);
  private caret: { field: HTMLTextAreaElement; locale: Locale } | null = null;
  protected readonly previewNote = computed(() =>
    this.updating() ? 'updating' : this.previewProblem() ? 'stale' : 'help',
  );
  protected readonly testing = signal(false);
  protected readonly recipients = signal<readonly string[]>([]);
  protected readonly chosen = signal<readonly string[]>([]);
  protected readonly scheduling = signal(false);
  protected readonly audience = signal<CampaignAudience | null>(null);
  protected readonly cancelling = signal(false);
  protected readonly leaving = signal(false);
  private decide: ((leave: boolean) => void) | null = null;
  private focusName = false;
  protected readonly when = signal('');
  protected readonly zone = computed(() => this.site()?.timezone ?? 'Europe/Berlin');
  protected readonly status = computed(() => this.saved()?.status ?? 'draft');
  protected readonly editable = computed(() => ['draft', 'scheduled'].includes(this.status()));
  protected readonly dirty = computed(() => {
    const base = this.saved();
    if (!base) {
      return (
        this.name() !== '' ||
        Object.keys(this.content()).length > 0 ||
        this.targetLists().length > 0 ||
        this.segmentId() !== ''
      );
    }
    return (
      this.name() !== base.name ||
      JSON.stringify(this.content()) !== JSON.stringify(base.content) ||
      (this.session.can('newsletter.subscribers.read') &&
        JSON.stringify([this.targetLists(), this.segmentId()]) !==
          JSON.stringify([base.target?.lists ?? [], base.target?.segment?.id ?? '']))
    );
  });
  protected readonly version = computed(
    (): CampaignVersion => this.content()[this.active()] ?? EMPTY,
  );
  protected readonly tone = (status: CampaignDetail['status']): BadgeTone =>
    CAMPAIGN_STATE_TONES[status];
  protected readonly defaultLocale = computed(() => this.site()?.defaultLocale ?? 'en');
  protected readonly resuming = signal(false);
  protected readonly savingScheduled = signal(false);
  protected readonly sendWhen = signal('later');
  /** The problem the send dialog shows as an alert; a wrong time is shown once, at its field. */
  protected readonly sendProblem = computed(() => {
    const key = this.problem();
    return key === 'past' || key === 'invalidTime' ? null : key;
  });
  protected readonly retryAfter = signal<number | null>(null);
  protected readonly canSchedule = computed(
    () =>
      this.status() === 'draft' &&
      !this.dirty() &&
      !(this.saved()?.testRequired && !this.saved()?.tested),
  );
  protected readonly locked = computed(
    () => !this.editable() || !this.session.can('newsletter.campaigns.write'),
  );
  protected readonly segmentOptions = computed(() => {
    this.lang();
    return [
      { value: '', label: this.transloco.translate('admin.campaign.target.noSegment') },
      ...(this.audienceData()?.segments ?? []).map(row => ({ value: row.id, label: row.name })),
    ];
  });
  protected readonly whenOptions = computed(() => {
    this.lang();
    return ['now', 'later'].map(value => ({
      value,
      label: this.transloco.translate('admin.campaign.send.' + value),
    }));
  });
  protected readonly statusCopy = computed(() => {
    const base = this.saved();
    if (!base) return 'new';
    if (base.status === 'draft')
      return base.tested
        ? this.session.can('newsletter.campaigns.send')
          ? 'tested'
          : 'testedEditorial'
        : base.testRequired
          ? 'testRequired'
          : 'testOptional';
    return base.status;
  });
  /**
   * The last test while the mail server has not accepted it (issue 1796): the success text of `statusCopy` waits for
   * the acceptance; a waiting mail says so, a failed one gives the reason the Outbox gives.
   */
  protected readonly testOutcome = computed(() => {
    const base = this.saved();
    const mail = base?.status === 'draft' && base.tested ? base.testMail : null;
    if (!mail || mail.state === 'accepted') return null;
    return {
      text: `admin.communication.testStatus.${mail.state}`,
      failed: mail.state === 'failed' || mail.state === 'unknown',
      reason:
        mail.state === 'failed' || mail.state === 'unknown' ? failureReason(mail.reason) : null,
    };
  });
  protected readonly statusFacts = computed(() => {
    const base = this.saved();
    return {
      when: this.dateText(
        base?.status === 'scheduled'
          ? base.scheduledAt
          : base?.status === 'draft'
            ? base.testedAt
            : (base?.finishedAt ?? base?.updatedAt ?? null),
      ),
      zone: this.zone(),
      count: base?.expectedRecipients ?? 0,
    };
  });
  protected readonly partial = computed(() => (this.counters()?.failed ?? 0) > 0);
  protected readonly counters = computed(() => {
    const c = this.saved()?.counters;
    return c
      ? {
          selected: c.selected,
          erased: c.erased ?? 0,
          queued: c.queued + c.sending,
          accepted: c.accepted,
          failed: c.failed + c.unknown,
          suppressed: c.suppressed,
          skipped: c.skipped,
        }
      : null;
  });
  protected readonly counterKeys = [
    'selected',
    'queued',
    'accepted',
    'failed',
    'suppressed',
    'skipped',
  ] as const;
  protected readonly placeholders = {
    unsubscribeUrl: '{unsubscribeUrl}',
    preferencesUrl: '{preferencesUrl}',
    name: '{campaignName}',
    'name|dear reader': '{campaignNameFallback}',
  };
  protected readonly errorField = signal<string | null>(null);

  /** Restore literal mail placeholders after Transloco has finished its recursive interpolation. */
  protected campaignText(key: string): string {
    this.lang();
    return this.transloco
      .translate<string>(key, this.placeholders)
      .replaceAll('{unsubscribeUrl}', '{{unsubscribeUrl}}')
      .replaceAll('{preferencesUrl}', '{{preferencesUrl}}')
      .replaceAll('{campaignName}', '{{name}}')
      .replaceAll('{campaignNameFallback}', '{{name|dear reader}}');
  }

  protected fieldError(field: string): string {
    return this.errorField() === field && this.problem()
      ? this.campaignText('admin.campaign.problem.' + this.problem())
      : '';
  }

  protected openRemedy(reason: string): void {
    if (reason === 'newsletter_held') void this.router.navigate(['/email/delivery']);
    else
      void this.router.navigate(['/email/settings'], {
        fragment: reason === 'communication_paused' ? 'mail-policy' : 'mail-smtp',
      });
  }

  protected manageLists(): void {
    void this.router.navigate(['/newsletter/lists']);
  }

  protected operatorSettings(): void {
    void this.router.navigate(['/settings/operator']);
  }

  protected languageState(locale: Locale): string {
    const version = this.content()[locale] ?? EMPTY;
    if (version.subject.trim() && version.body.trim()) return 'written';
    if (version.subject.trim() || version.body.trim() || version.preheader.trim())
      return 'incomplete';
    return locale === this.defaultLocale() ? 'missing' : 'fallback';
  }

  protected languageDetail(locale: Locale): string {
    return !this.content()[locale]?.subject.trim() ? 'subjectMissing' : 'bodyMissing';
  }

  protected listName(names: Readonly<Record<string, string>>, key: string): string {
    return names[this.lang() ?? 'en'] ?? Object.values(names)[0] ?? key;
  }

  protected requestSave(): void {
    if (this.status() === 'scheduled') this.savingScheduled.set(true);
    else void this.save();
  }

  constructor() {
    let identity = '';
    effect(() => {
      const current = `${this.id()}:${this.session.me()?.id ?? ''}:${this.session.generation()}`;
      if (identity && current !== identity) this.inspectionOpen.set(false);
      identity = current;
    });
    afterRenderEffect(() => {
      const dialog = this.inspection();
      const saved = dialog.inspectionToRestore();
      if (
        !this.inspectionOpen() &&
        this.canInspect() &&
        this.saved()?.id === this.id() &&
        saved?.entry === 'campaign' &&
        saved.campaignId === this.id()
      )
        dialog.restoreInspection();
    });
    effect(() => {
      const loaded = this.detail.hasValue() ? this.detail.value() : undefined;
      if (loaded) untracked(() => this.apply(loaded));
    });
    // The worker decides the outcome of a test: ask again while its mail waits; only the outcome is taken over.
    let polled = '';
    let polls = 0;
    effect(cleanup => {
      const base = this.saved();
      const state = base?.status === 'draft' ? base.testMail?.state : undefined;
      if (!base || (state !== 'queued' && state !== 'sending')) return;
      const key = `${base.id}:${base.testedAt ?? ''}`;
      if (key !== polled) {
        polled = key;
        polls = 0;
      }
      if (++polls > TEST_POLLS) return;
      const request = timer(TEST_POLL_MS)
        .pipe(
          switchMap(() => this.api.get(base.id)),
          catchError(() => of(null)),
        )
        .subscribe(fresh => {
          if (fresh)
            this.saved.update(current =>
              current?.id === fresh.id && current.testedAt === fresh.testedAt
                ? { ...current, testMail: fresh.testMail ?? null }
                : current,
            );
        });
      cleanup(() => request.unsubscribe());
    });
    effect(() => {
      this.when();
      untracked(() => {
        if (this.sendProblem() === null && this.problem() !== null) this.problem.set(null);
      });
    });
    let previousLocale: Locale | undefined;
    let previousRetry = 0;
    let previousNameVariant: CampaignNameVariant | undefined;
    effect(cleanup => {
      const locale = this.active();
      const version = this.version();
      const retry = this.previewRetry();
      const nameVariant = this.previewNameVariant();
      const suspended = !this.visible() || this.composing();
      if (!this.isNew() && !this.saved()) return;
      const delay =
        previousLocale !== locale || previousRetry !== retry || previousNameVariant !== nameVariant
          ? 0
          : 800;
      previousLocale = locale;
      previousRetry = retry;
      previousNameVariant = nameVariant;
      untracked(() => {
        this.previewProblem.set(null);
        if (!version.subject.trim() && !version.body.trim()) {
          this.preview.set(null);
          this.updating.set(false);
          return;
        }
        this.updating.set(true);
        if (suspended) return;
        const request = timer(delay)
          .pipe(
            switchMap(() =>
              adminMutation(this.api.preview(locale, version, nameVariant), 'outcome'),
            ),
          )
          .subscribe({
            next: mail => {
              this.preview.set(mail);
              this.updating.set(false);
            },
            error: error => {
              const problem = toApiError(error);
              this.previewProblem.set(
                problem.status === 422 ? campaignProblemOf(problem) : 'failed',
              );
              this.updating.set(false);
            },
          });
        cleanup(() => request.unsubscribe());
      });
    });
  }

  /** Asks before the route leaves unsaved text (the leave guard of the admin). */
  public canLeave(): boolean | Promise<boolean> {
    if (this.busy()) return false;
    if (!this.dirty()) return true;
    this.leaving.set(true);
    return new Promise(resolve => {
      this.decide = resolve;
    });
  }

  protected answer(leave: boolean): void {
    this.decide?.(leave);
    this.decide = null;
    this.leaving.set(false);
  }

  protected unload(event: BeforeUnloadEvent): void {
    if (this.dirty() || this.busy()) event.preventDefault();
  }

  protected setName(value: string): void {
    this.name.set(value);
  }

  protected toggleList(id: string, on: boolean): void {
    this.targetLists.update(lists => (on ? [...lists, id] : lists.filter(item => item !== id)));
  }

  protected setSegment(value: string): void {
    this.segmentId.set(value);
  }

  /** The names of the target for the schedule confirmation: the lists and the segment, or everyone. */
  protected targetText(): string {
    const data = this.audienceData();
    const lists = this.targetLists().map(id => {
      const list = data?.lists.find(item => item.id === id);
      return list ? this.listName(list.names, list.key) : '';
    });
    const segment = data?.segments.find(item => item.id === this.segmentId())?.name;
    return [...lists, ...(segment ? [segment] : [])].join(', ');
  }

  protected inspect(sending: '' | 'failed', event: Event): void {
    if (!this.canInspect() || !this.saved()?.counters?.selected) return;
    const element = this.document.defaultView?.HTMLElement;
    this.inspectionOpener =
      element && event.target instanceof element ? event.target.closest('button') : null;
    this.inspectionSending.set(sending);
    this.inspectionOpen.set(true);
  }

  protected inspectionClosed(): void {
    if (this.inspectionOpener?.isConnected) this.inspectionOpener.focus();
    else {
      const heading = this.root.nativeElement.querySelector<HTMLElement>('#campaign-status');
      heading?.setAttribute('tabindex', '-1');
      heading?.focus();
    }
    this.inspectionOpener = null;
  }

  /** Refresh evidence counters without replacing unsaved campaign content or target fields. */
  protected async inspectionChanged(): Promise<void> {
    const id = this.id();
    const account = this.session.me()?.id;
    const generation = this.session.generation();
    try {
      const campaign = await firstValueFrom(this.api.get(id));
      if (
        this.id() === id &&
        this.canInspect() &&
        this.session.me()?.id === account &&
        this.session.generation() === generation
      )
        this.saved.update(saved => (saved ? { ...saved, counters: campaign.counters } : saved));
    } catch {
      // The explicit editor refresh remains available after a failed counter refresh.
    }
  }

  protected setField(field: keyof CampaignVersion, value: string): void {
    this.content.update(content => ({
      ...content,
      [this.active()]: { ...(content[this.active()] ?? EMPTY), [field]: value },
    }));
  }

  protected dateText(value: string | null): string {
    if (!value) return '—';
    return new Intl.DateTimeFormat(this.lang() ?? 'en', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: this.zone(),
    }).format(new Date(value));
  }

  /** A closed question about the schedule is asked again, an open one has its answer already. */
  private retrySave(): void {
    if (this.savingScheduled()) void this.save();
    else this.requestSave();
  }

  protected async save(): Promise<void> {
    if (
      this.locked() ||
      !this.dirty() ||
      (this.status() === 'scheduled' && !this.savingScheduled())
    )
      return;
    const draft = {
      name: this.name(),
      content: this.content(),
      ...(this.session.can('newsletter.subscribers.read') &&
      this.session.can('newsletter.campaigns.send')
        ? { target: { lists: this.targetLists(), segmentId: this.segmentId() } }
        : {}),
    };
    const base = this.saved();
    await this.run('save', async () => {
      const result = base
        ? await firstValueFrom(
            adminMutation(this.api.update(base.id, base.version, draft), {
              failure: this.saveFailure,
              reload: () => this.reload(),
              retry: () => this.retrySave(),
            }),
          )
        : await firstValueFrom(
            adminMutation(this.api.create(draft), {
              failure: this.saveFailure,
              reload: () => this.reload(),
              retry: () => this.retrySave(),
            }),
          );
      this.apply(result);
      this.savingScheduled.set(false);
      this.toasts.show(this.transloco.translate('admin.campaign.saved'), {
        kind: 'success',
        snackbar: true,
      });
      if (!base) {
        this.busy.set(null);
        await this.router.navigate(['/newsletter/campaigns', result.id], {
          replaceUrl: true,
          queryParams: this.backQuery(),
          preserveFragment: true,
        });
      }
    });
  }

  protected showPreview(): void {
    this.previewing.set(true);
    this.previewRetry.update(value => value + 1);
  }

  protected rememberCaret(event: FocusEvent): void {
    const field = event.target as HTMLTextAreaElement | null;
    if (field?.tagName === 'TEXTAREA') this.caret = { field, locale: this.active() };
  }

  protected insertImage(asset: MediaAsset): void {
    if (
      this.locked() ||
      this.busy() === 'save' ||
      !this.session.can('media.read') ||
      asset.kind !== 'image' ||
      asset.status !== 'ready'
    )
      return;
    const field =
      this.caret?.locale === this.active() && this.caret.field.isConnected
        ? this.caret.field
        : null;
    // Characters, as the server counts them; a backslash would escape the closing bracket.
    const alt = Array.from((asset.alt[this.active()] ?? '').replace(/[[\]\\\r\n]/g, ''))
      .slice(0, 200)
      .join('');
    const result = insertBodyBlock(
      this.version().body,
      field?.selectionStart ?? this.version().body.length,
      `![${alt}](media:${asset.id})`,
    );
    this.setField('body', result.source);
    this.choosingImage.set(false);
    setTimeout(() => {
      field?.focus();
      field?.setSelectionRange(result.caret, result.caret);
    });
  }

  /**
   * A link to a document of the library by its id (issue 2598): the selected words become the link text, else the
   * title of the document. A document that is not released is refused when the campaign is saved.
   */
  protected insertDocument(asset: MediaAsset): void {
    if (
      this.locked() ||
      this.busy() === 'save' ||
      !this.session.can('media.read') ||
      asset.kind !== 'document' ||
      asset.status !== 'ready' ||
      asset.trashed === true
    )
      return;
    const field =
      this.caret?.locale === this.active() && this.caret.field.isConnected
        ? this.caret.field
        : null;
    const body = this.version().body;
    const start = field?.selectionStart ?? body.length;
    const end = field?.selectionEnd ?? start;
    const words = body.slice(Math.min(start, end), Math.max(start, end));
    const label =
      words.trim() === ''
        ? mediaLabel(asset, this.active(), this.active())
        : mediaSelectionText(words);
    const link = mediaDocumentLink(asset.id, label);
    this.choosingDocument.set(false);
    if (link === null) return;
    // The server reads a link only up to this length (issue 2598): refused here, at the field, instead of at saving.
    if (Array.from(label.replace(/\s+/g, ' ').trim()).length > DOCUMENT_LABEL_LIMIT) {
      this.problem.set('documentLabelTooLong');
      this.errorField.set('content.' + this.active() + '.body');
      return;
    }
    if (this.problem() === 'documentLabelTooLong') this.problem.set(null);
    const result = insertBodyText(body, start, end, link);
    this.setField('body', result.source);
    setTimeout(() => {
      field?.focus();
      field?.setSelectionRange(result.caret, result.caret);
    });
  }

  protected async openTest(): Promise<void> {
    if (!this.saved() || this.dirty() || !this.editable()) return;
    await this.run('test', async () => {
      this.recipients.set((await firstValueFrom(this.api.testRecipients())).recipients);
      this.chosen.set([]);
      this.testing.set(true);
    });
  }

  protected choose(address: string, on: boolean): void {
    this.chosen.update(list => (on ? [...list, address] : list.filter(item => item !== address)));
  }

  protected async sendTest(): Promise<void> {
    const base = this.saved();
    if (!base || this.dirty() || !this.testing() || this.chosen().length === 0) return;
    await this.run('test', async () => {
      const result = await firstValueFrom(
        adminMutation(
          this.api.sendTest(base.id, this.active(), this.chosen(), this.testNameVariant()),
          'outcome',
        ),
      );
      this.apply(result);
      this.testing.set(false);
      // queued, not sent: the status says when the mail server accepted it (issue 1796)
      this.toasts.show(this.transloco.translate('admin.communication.testStatus.queued'), {
        kind: 'success',
        snackbar: true,
      });
    });
  }

  protected async openSchedule(): Promise<void> {
    if (!this.canSchedule() || !this.session.can('newsletter.campaigns.send')) return;
    this.sendWhen.set('later');
    this.scheduling.set(true);
    this.audience.set(null);
    await this.run('audience', async () => {
      this.audience.set(await firstValueFrom(this.api.audience(this.id())));
    });
  }

  protected closeSchedule(): void {
    this.scheduling.set(false);
    this.problem.set(null);
  }

  protected async confirmSchedule(): Promise<void> {
    if (!this.scheduling() || !this.canSchedule()) return;
    const count = this.audience()?.recipients;
    const at =
      this.sendWhen() === 'now' ? new Date().toISOString() : zonedIso(this.when(), this.zone());
    if (
      count === undefined ||
      count === 0 ||
      at === null ||
      new Date(at).getTime() < Date.now() - 1000
    ) {
      this.problem.set(
        at === null || (at && new Date(at).getTime() < Date.now() - 1000) ? 'past' : 'noRecipients',
      );
      return;
    }
    await this.run('schedule', async () => {
      this.apply(
        await firstValueFrom(adminMutation(this.api.schedule(this.id(), at, count), 'outcome')),
      );
      this.scheduling.set(false);
      this.toasts.show(
        this.transloco.translate(
          'admin.campaign.send.' + (this.sendWhen() === 'now' ? 'started' : 'scheduled'),
          { when: this.dateText(at) },
        ),
        { kind: 'success', snackbar: true },
      );
    });
    if (this.problem() === 'countChanged') {
      this.audience.set(null);
      this.busy.set('audience');
      try {
        this.audience.set(await firstValueFrom(this.api.audience(this.id())));
      } catch (error) {
        this.problem.set(campaignProblemOf(toApiError(error)));
      } finally {
        this.busy.set(null);
      }
    }
  }

  protected async control(action: 'pause' | 'resume' | 'cancel'): Promise<void> {
    if ((action === 'resume' && !this.resuming()) || (action === 'cancel' && !this.cancelling()))
      return;
    await this.run('control', async () => {
      this.apply(await firstValueFrom(adminMutation(this.api[action](this.id()), 'outcome')));
      this.cancelling.set(false);
      this.resuming.set(false);
      this.toasts.show(this.transloco.translate('admin.campaign.done.' + action), {
        kind: 'success',
        snackbar: true,
      });
    });
  }

  protected async duplicate(): Promise<void> {
    const base = this.saved();
    if (!base || this.dirty()) return;
    await this.run('save', async () => {
      const copy = await firstValueFrom(adminMutation(this.api.duplicate(base.id), 'outcome'));
      this.busy.set(null);
      this.focusName = true;
      await this.router.navigate(['/newsletter/campaigns', copy.id], {
        queryParams: this.backQuery(),
        preserveFragment: true,
      });
      this.toasts.show(this.transloco.translate('admin.campaign.done.duplicate'), {
        kind: 'success',
        snackbar: true,
      });
    });
  }

  protected reload(): void {
    this.detail.reload();
  }

  private apply(campaign: CampaignDetail): void {
    this.saved.set(campaign);
    this.name.set(campaign.name);
    this.content.set(campaign.content);
    this.targetLists.set(campaign.target?.lists ?? []);
    this.segmentId.set(campaign.target?.segment?.id ?? '');
    if (this.focusName) {
      this.focusName = false;
      setTimeout(() =>
        this.root.nativeElement.querySelector<HTMLInputElement>('input[name="name"]')?.focus(),
      );
    }
  }

  private async run(kind: Busy, work: () => Promise<void>): Promise<void> {
    this.saveFailure.clear();
    if (this.busy()) return;
    this.busy.set(kind);
    this.problem.set(null);
    this.retryAfter.set(null);
    this.errorField.set(null);
    try {
      await work();
    } catch (error: unknown) {
      if (
        kind === 'save' &&
        this.saveFailure.capture(
          error,
          () => this.retrySave(),
          () => this.reload(),
        )
      )
        return;
      const apiError = toApiError(error);
      this.problem.set(campaignProblemOf(apiError));
      if (apiError.status === 429) this.retryAfter.set(apiError.retryAfter ?? 60);
      const field = apiError.violations[0]?.field;
      if (
        field &&
        (kind === 'save' || kind === 'schedule') &&
        (field === 'name' || field.startsWith('content.'))
      ) {
        if (kind === 'schedule') this.scheduling.set(false);
        this.errorField.set(field);
        const locale = SUPPORTED_LOCALES.find(locale =>
          field.startsWith('content.' + locale + '.'),
        );
        if (locale) this.active.set(locale);
        setTimeout(() =>
          this.root.nativeElement
            .querySelector<HTMLElement>(
              field === 'name'
                ? 'input[name="name"]'
                : field.endsWith('.body')
                  ? 'textarea'
                  : field.endsWith('.subject')
                    ? 'input[name="subject"]'
                    : 'input[name="preheader"]',
            )
            ?.focus(),
        );
      }
    } finally {
      this.busy.set(null);
    }
  }
}

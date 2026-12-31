import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  Alert,
  BlockSamplePreview,
  BlockSamples,
  Button,
  FormFieldWrapper,
  injectLocale,
  Link,
  Select,
  Skeleton,
} from '@basic/components';
import { AdminHint, AdminHints } from '@basic/features/admin-layout';
import { formattingReferencePath, type Locale } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { filter, firstValueFrom, merge } from 'rxjs';

/** Presentation-only help: no draft input, editor output, API or form binding. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'bx-block-examples',
  imports: [
    AdminHint,
    Alert,
    BlockSamplePreview,
    Button,
    FormFieldWrapper,
    Link,
    Select,
    Skeleton,
    TranslocoPipe,
  ],
  templateUrl: './block-examples.html',
  styleUrl: './block-examples.scss',
})
export class BlockExamples {
  public readonly locale = input.required<Locale>();
  private readonly adminLocale = injectLocale();
  protected readonly formattingReference = computed(() =>
    formattingReferencePath(this.adminLocale()),
  );
  private readonly catalogue = inject(BlockSamples);
  private readonly hints = inject(AdminHints);
  private readonly text = inject(TranslocoService);
  private readonly texts = toSignal(
    merge(
      this.text.langChanges$,
      this.text.events$.pipe(filter(event => event.type === 'translationLoadSuccess')),
    ),
  );
  protected readonly selected = signal('text');
  private readonly hydrated = signal(false);
  protected readonly open = computed(
    () => this.hydrated() && this.hints.opened('content.block-examples'),
  );

  constructor() {
    // Account preferences live in browser storage; claim the collapsed server DOM before restoring descendants.
    afterNextRender(() => this.hydrated.set(true));
  }
  protected readonly language = resource({
    params: () => this.locale(),
    loader: ({ params }) => firstValueFrom(this.text.load(params)),
  });
  protected readonly samples = computed(() => {
    this.texts();
    return this.language.hasValue() ? this.catalogue.samples(this.locale()) : [];
  });
  protected readonly options = computed(() =>
    this.samples().map(sample => ({
      value: sample.type,
      label: this.text.translate<string>(sample.titleKey),
    })),
  );
  protected readonly sample = computed(
    () => this.samples().find(sample => sample.type === this.selected()) ?? this.samples()[0],
  );
}

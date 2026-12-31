import { NgComponentOutlet, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  PendingTasks,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { ErrorState } from '../error-state/error-state';
import { Skeleton } from '../skeleton/skeleton';

import { type PublicBlock, blockWide } from './block';
import { BlockRegistry } from './block-registry';

const warned = new Set<string>();

export type BlockRenderState = 'loading' | 'ready' | 'failed';

/**
 * The renderer of the blocks of a page (R-32-52): each block in order, through the component the registry names for
 * its type. A type without a component renders nothing and is logged once, never rendered raw. Blocks are plain
 * stacked sections: spacing comes from this host, layout from the design-system component of the type.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgComponentOutlet, NgTemplateOutlet, ErrorState, Skeleton, TranslocoPipe],
  selector: 'bx-blocks',
  styleUrl: './blocks.scss',
  host: {
    '[attr.data-framed]': "framed() ? '' : null",
    '[attr.data-edge]': "edge() === 'content' ? 'content' : null",
    '[attr.data-spacing]': "spacing() === 'section' ? 'section' : null",
  },
  template: `@if (framed()) {
      @for (entry of entries(); track entry.block.id) {
        <section
          class="item"
          [attr.data-block]="entry.block.type"
          [attr.data-span]="entry.span"
          [attr.data-tone]="entry.tone"
        >
          <div class="inner">
            <ng-container *ngTemplateOutlet="content; context: { $implicit: entry }" />
          </div>
        </section>
      }
    } @else {
      @for (entry of entries(); track entry.block.id) {
        <section class="item" [attr.data-block]="entry.block.type">
          <ng-container *ngTemplateOutlet="content; context: { $implicit: entry }" />
        </section>
      }
    }
    <ng-template #content let-entry>
      @if (entry.component) {
        <ng-container *ngComponentOutlet="entry.component; inputs: { block: entry.block }" />
      } @else if (entry.failed) {
        <bx-error-state [problem]="{ title: 'alert.tone.error' | transloco }" />
      } @else {
        <bx-skeleton [lines]="2" />
      }
    </ng-template>`,
})
export class Blocks {
  /** Presentation feedback for surrounding previews; block rendering and hydration remain owned here. */
  public readonly stateChange = output<BlockRenderState>();
  public readonly blocks = input.required<readonly PublicBlock[]>();
  /**
   * The page frame lets blocks span it: the host then takes the full page width and each block sits in the reading
   * column, the wide column or a full-width band as its type declares (`BlockFrame`) or, without a frame of the type,
   * as the `width` of the block says. Off by default: the blocks
   * stay stacked in the column of the parent, as they always were.
   */
  public readonly framed = input(false);
  /** `content` starts the reading column of the core blocks at the wide content edge (framed only). */
  public readonly edge = input<'column' | 'content'>('column');
  /** `section` takes the padding of the bands from the `sectionGap` tokens (framed only). */
  public readonly spacing = input<'default' | 'section'>('default');
  private readonly registry = inject(BlockRegistry);
  private readonly pendingTasks = inject(PendingTasks);
  private readonly destroyRef = inject(DestroyRef);
  private readonly settled = signal<ReadonlySet<string>>(new Set());
  private readonly requested = new Set<string>();
  private readonly firstPassDone = signal(false);
  private readonly hasRendered = signal(false);
  private initialBlocks: readonly PublicBlock[] | undefined;

  constructor() {
    effect(() => {
      const settled = this.settled();
      const types = [...new Set(this.blocks().map(block => block.type))];
      const failed = types.some(
        type =>
          !this.registry.has(type) || (settled.has(type) && this.registry.component(type) === null),
      );
      const loading = types.some(
        type =>
          this.registry.has(type) && this.registry.component(type) === null && !settled.has(type),
      );
      this.stateChange.emit(failed ? 'failed' : loading ? 'loading' : 'ready');
    });
    // Browser only: keep the initial ordered claim atomic, then allow per-block states after a render or input change.
    afterRenderEffect(() => {
      if (this.entries().length > 0) this.hasRendered.set(true);
      this.firstPassDone.set(true);
    });
    effect(() => {
      const types = [...new Set(this.blocks().map(block => block.type))];
      untracked(() => {
        const lazy = types.filter(
          type =>
            this.registry.has(type) &&
            this.registry.component(type) === null &&
            !this.requested.has(type),
        );

        for (const type of lazy) {
          // Remember failures for this renderer; a new renderer may retry through the registry.
          this.requested.add(type);
          this.pendingTasks.run(async () => {
            await this.registry.resolve(type);
            if (!this.destroyRef.destroyed) {
              this.settled.update(settled => new Set([...settled, type]));
            }
          });
        }
      });
    });
  }

  protected readonly entries = computed(() => {
    const blocks = this.blocks();
    const settled = this.settled();
    this.initialBlocks ??= blocks;
    const progressive =
      this.firstPassDone() && (this.hasRendered() || blocks !== this.initialBlocks);

    // Public bootstrap preloads SSR types through provideBlockHydration. For a new client-only renderer, wait
    // for the initial ordered batch; PendingTasks alone cannot preserve SSR views after a render of an empty loop.
    if (
      !progressive &&
      blocks.some(
        block =>
          this.registry.has(block.type) &&
          this.registry.component(block.type) === null &&
          !settled.has(block.type),
      )
    ) {
      return [];
    }

    let alternate = 0;

    return blocks.flatMap(block => {
      const component = this.registry.component(block.type);

      if (!this.registry.has(block.type)) {
        if (!warned.has(block.type)) {
          warned.add(block.type);
          console.warn(`Block type "${block.type}" has no component; it is not rendered.`);
        }

        return [];
      }
      if (component === null && !progressive) return [];

      const frame = this.registry.frame(block.type);
      const span =
        frame !== null && frame.span !== 'head' ? frame.span : blockWide(block) ? 'wide' : 'column';
      const tone =
        frame !== null && frame.span === 'band'
          ? frame.tone === 'alternate'
            ? alternate++ % 2 === 0
              ? 'muted'
              : 'plain'
            : frame.tone
          : null;

      return [{ block, component, span, tone, failed: settled.has(block.type) }];
    });
  });
}

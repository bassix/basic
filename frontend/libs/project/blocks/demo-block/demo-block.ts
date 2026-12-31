import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import {
  type BlockComponent,
  RichText,
  Motion,
  motionScore,
  type PublicBlock,
  blockHref,
  blockHtml,
  blockItems,
  blockPicture,
  blockText,
  isExternalHref,
  itemImage,
} from '@basic/components';

import { DemoCategory } from '../demo-category';

/**
 * The example of a project block type (R-32-04): `x-demo` shows a heading, an intro and cards with a picture and a
 * link. It reads the public fields of `App\Project\Content\DemoBlock`, takes every link through `blockHref`, renders
 * Markdown only through `bx-rich-text` and styles with tokens; copy it for the first type of a project.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RichText, Motion, DemoCategory],
  selector: 'bx-demo-block',
  styleUrl: './demo-block.scss',
  host: { '[attr.data-variant]': 'block().variant ?? "light"' },
  template: `<section>
    <div class="intro" [class.illustrated]="motion() === 'rotate'">
    @if (motion() === 'rotate') {
      <bx-motion [score]="rotation" [label]="heading()" decorative>
        <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
          <g bxMotionPart="wheel"><circle cx="50" cy="50" r="18" class="shape" /><circle cx="50" cy="32" r="5" class="marker" /></g>
        </svg>
      </bx-motion>
    }
    <div class="intro-copy">
    @if (motion() === 'ticker') {
      <!-- the moving words reach the corner where the sign of the page would stand -->
      <bx-motion [score]="ticker" [label]="heading()" control="strip">
        <div class="ticker" bxMotionPart="line"><h2>{{ heading() }}</h2></div>
      </bx-motion>
    } @else {
    <h2>
      @if (more(); as href) {
        <a [href]="href" [attr.rel]="external(href) ? 'noopener noreferrer' : null">{{ heading() }}</a>
      } @else {
        {{ heading() }}
      }
    </h2>
    }
    @if (intro()) {
      <bx-rich-text [html]="intro()" />
    }
    </div>
    </div>
    @if (cards().length > 0) {
      <ul class="cards">
        @for (card of cards(); track $index) {
          <li>
            @if (card.label) { <span class="category" [bxDemoCategory]="card.category">{{ card.label }}</span> }
            @if (card.picture; as picture) {
              <picture>
                @for (source of picture.sources; track source.mime) {
                  <source [type]="source.mime" [srcset]="source.srcset" sizes="(min-width: 68rem) 20rem, 50vw" />
                }
                <img [src]="picture.url" [alt]="picture.alt" [width]="picture.width" [height]="picture.height" loading="lazy" />
              </picture>
            }
            <h3>
              @if (card.href; as href) {
                <a [href]="href" [attr.rel]="external(href) ? 'noopener noreferrer' : null">{{ card.title }}</a>
              } @else {
                {{ card.title }}
              }
            </h3>
          </li>
        }
      </ul>
    }
  </section>`,
})
export class DemoBlock implements BlockComponent {
  private category(index: number): string {
    const value = blockItems(this.block(), 'categories')[index]?.['name'];
    return typeof value === 'string' ? value : '';
  }

  public readonly block = input.required<PublicBlock>();
  protected readonly motion = computed(() => blockText(this.block(), 'motion'));
  protected readonly rotation = motionScore({
    wheel: { kind: 'rotate', period: 36, origin: [50, 50] },
  });
  protected readonly ticker = motionScore({ line: { kind: 'ticker', speed: 20 } });
  protected readonly heading = computed(() => blockText(this.block(), 'heading'));
  protected readonly intro = computed(() => blockHtml(this.block(), 'intro'));
  protected readonly external = isExternalHref;
  protected readonly more = computed(() => blockHref(this.block().fields['more']));
  protected readonly cards = computed(() =>
    blockItems(this.block(), 'cards').map((card, index) => ({
      category: this.category(index),
      label: typeof card['categoryLabel'] === 'string' ? card['categoryLabel'] : '',
      title: typeof card['title'] === 'string' ? card['title'] : '',
      href: blockHref(card['href']),
      picture: blockPicture(itemImage(card, 'photo'), ''),
    })),
  );
}

import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  type AfterViewChecked,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AccordionItem,
  Alert,
  ContactCta,
  FormatDate,
  PageHead,
  type SectionSpy,
  injectLocale,
  injectPageFrame,
  spySections,
} from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

interface Section {
  readonly id: string;
  readonly title: string;
}

/** The id of the second-level heading at `index` (from 0) of the text. */
const sectionId = (index: number): string => `section-${index + 1}`;

/**
 * Template of a legal page (R-23-12): the head of a content page (breadcrumb, the title as the first-level heading,
 * the date of the last update from `updatedAt`, an ISO 8601 timestamp, shown in the language and time zone of the
 * site) and the text in the default slot, usually a `bx-rich-text`, in the reading column of the head. The
 * second-level headings of the text (`headings`, in their order, from `richTextHeadings`) make a section index that is
 * part of the server render: below xl a closed disclosure above the text, from xl a column in the left margin of
 * the text that sticks below the header and marks the section in view (`spySections`, no scroll listener). The
 * layout gives the headings of the text their ids after every render, on the server too, so the entries work
 * without JavaScript. Printed (R-23-37) the text uses the full width, the index is left out and a line with the
 * address of the page appears, which is read in the browser after the first render. With `templateNotice` an info
 * alert below the text says that the page is a template that a lawyer has to review before the site goes live
 * (R-91-06); it is part of the printout (the print rule of the page keeps its colors readable). The project option
 * `pageFrame.head` gives the head the dark band, the eyebrow (a translation key; `parent` has no meaning here) and the
 * content-edge alignment. By default the text and index stay in their column; `pageFrame.bodyAlign: 'content'`
 * anchors the reading text at the wide edge, with the index beside it.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AccordionItem,
    Alert,
    ContactCta,
    FormatDate,
    NgTemplateOutlet,
    PageHead,
    RouterLink,
    TranslocoPipe,
  ],
  selector: 'bx-legal-layout',
  styleUrl: './legal-layout.scss',
  templateUrl: './legal-layout.html',
})
export class LegalLayout implements AfterViewChecked {
  /** Embedded style guide examples use a lower heading level. */
  public readonly level = input<1 | 2 | 3 | 4>(1);
  public readonly title = input.required<string>();
  public readonly updatedAt = input.required<string>();
  public readonly templateNotice = input(false);
  /** The texts of the second-level headings of the text in their order; an empty one has no entry. */
  public readonly headings = input<readonly string[]>([]);

  protected readonly locale = injectLocale();
  /** The head options of the project (`pageFrame.head`): none by default, so the starter head stays. */
  protected readonly frame = injectPageFrame();
  protected readonly head = this.frame.head ?? {};
  protected readonly eyebrowKey =
    typeof this.head.eyebrow === 'object'
      ? this.head.eyebrow.key
      : (this.head.legalEyebrow ?? null);
  protected readonly address = signal('');
  protected readonly sections = computed<readonly Section[]>(() =>
    this.headings().flatMap((title, index) =>
      title === '' ? [] : [{ id: sectionId(index), title }],
    ),
  );
  /** The id of the section in view, for `aria-current`; set in the browser only. */
  protected readonly current = signal<string | null>(null);

  private readonly text = viewChild.required<ElementRef<HTMLElement>>('text');
  private spy: SectionSpy | null = null;

  constructor() {
    const document = inject(DOCUMENT);
    const destroyRef = inject(DestroyRef);

    // the address behind a proxy is only known in the browser, and so is the section in view
    afterNextRender(() => {
      const win = document.defaultView;
      const ids = new Set(this.sections().map(section => section.id));
      const targets = this.headingElements().filter(heading => ids.has(heading.id));

      this.address.set(document.location.href);

      if (win !== null && targets.length > 0) {
        this.spy = spySections(win, targets, id => this.current.set(id));
        destroyRef.onDestroy(() => this.spy?.stop());
      }
    });
  }

  /** Names the second-level headings of the text after every render, on the server too (the sanitizer drops ids). */
  public ngAfterViewChecked(): void {
    this.headingElements().forEach((heading, index) => {
      if (heading.id !== sectionId(index)) {
        heading.id = sectionId(index);
      }
    });
  }

  /** An entry was chosen: it is the current one at once, also when the page cannot scroll its heading to the top. */
  protected choose(id: string): void {
    this.current.set(id);
    this.spy?.pin(id);
  }

  private headingElements(): HTMLElement[] {
    return Array.from(this.text().nativeElement.querySelectorAll('h2'));
  }
}

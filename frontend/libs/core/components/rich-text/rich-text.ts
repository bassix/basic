import { DOCUMENT, isPlatformServer } from '@angular/common';
import {
  type AfterViewChecked,
  ApplicationRef,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  type ComponentRef,
  DestroyRef,
  EnvironmentInjector,
  Injector,
  PendingTasks,
  PLATFORM_ID,
  ViewEncapsulation,
  computed,
  effect,
  createComponent,
  inject,
  input,
  signal,
  untracked,
  afterNextRender,
  afterRenderEffect,
  viewChild,
  type ElementRef,
} from '@angular/core';
import { type SafeHtml, DomSanitizer } from '@angular/platform-browser';
import { CONTACT_KINDS, type ContactKind, decodeParts } from '@basic/api';
import { type Locale, localizeSegments } from '@basic/i18n';
import { TranslocoService } from '@jsverse/transloco';

import { injectPictureScheme } from '../blocks/scheme-picture';
import { ContactLink, contactHref } from '../contact-link/contact-link';
import { injectLocale } from '../format/locale';
import { Lightbox, type LightboxItem } from '../lightbox/lightbox';
import { PublicContacts } from '../public-contacts/public-contacts';

import { CodeHighlighting } from './code-highlighting';
import { type LegalContactPair, legalContactPairs } from './legal-contact-pairs';
import { cleanRichText } from './sanitize';
import { prepareSchemeMedia, updateSchemeMedia } from './scheme-media';

const isContactKind = (value: string | null): value is ContactKind =>
  CONTACT_KINDS.some(kind => kind === value);

/**
 * The HTML of the API (legal pages, later news): the body that the Markdown pipeline produced and the backend
 * sanitized. It is the only place of the app that trusts HTML (`bypassSecurityTrustHtml`), and it still cleans the
 * string first (`cleanRichText`) to preserve only the editorial allowlist and trusted contact placeholders.
 * Every `span.bx-contact[data-kind]` of the markup becomes a `bx-contact-link` in its place, on the
 * server too. Inline spans with masked `data-parts` stay spans on the server; the browser turns them into ordinary
 * anchors after hydration. Operator placeholders become empty link elements; the browser decodes their value after
 * hydration (R-95-06). After each block of the body that holds such a link follows the note of the footer for visitors
 * without JavaScript (`contact.noscript` and the link to the contact form, R-95-04) inside `noscript`, so it never
 * shows while JavaScript runs. Typography of the content: `rich-text.scss`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  imports: [Lightbox],
  selector: 'bx-rich-text',
  styleUrls: ['./rich-text.scss', './rich-text-editorial.scss'],
  templateUrl: './rich-text.html',
})
export class RichText implements AfterViewChecked {
  /** The sanitized HTML string as the API delivers it. */
  public readonly html = input.required<string>();
  /** Blog-generated pictures only; generic and legal RichText retain their existing allowlist. */
  public readonly responsiveMedia = input(false);

  private readonly sanitizer = inject(DomSanitizer);
  private readonly scheme = injectPictureScheme();
  private readonly document = inject(DOCUMENT);
  private readonly application = inject(ApplicationRef);
  private readonly environment = inject(EnvironmentInjector);
  private readonly injector = inject(Injector);
  private readonly transloco = inject(TranslocoService);
  private readonly locale = injectLocale();
  private readonly highlighting = inject(CodeHighlighting);
  private readonly pendingTasks = inject(PendingTasks);
  private readonly destroyRef = inject(DestroyRef);
  private readonly server = isPlatformServer(inject(PLATFORM_ID));
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');
  private readonly links: (ComponentRef<ContactLink> | ComponentRef<PublicContacts>)[] = [];
  private rendered: SafeHtml | undefined;
  private renderedNode: ChildNode | null = null;
  private listener: (() => void) | undefined;
  private hydrated = false;

  private readonly sanitized = computed(() =>
    cleanRichText(this.html(), this.document, this.responsiveMedia()),
  );
  private readonly highlighted = signal<{ source: string; value: string } | undefined>(undefined);

  private readonly prepared = computed(() => {
    const source = this.sanitized();
    const highlighted = this.highlighted();
    return (
      (highlighted?.source === source ? highlighted.value : this.highlighting.cached(source)) ??
      source
    );
  });
  // Preserve the SafeHtml identity when a failed import returns the same source: a redundant innerHTML write
  // would otherwise discard the contact views and table scroll wrappers already created for that source.
  protected readonly content = computed(() => {
    const html = this.prepared();
    const prepared = this.responsiveMedia()
      ? untracked(() =>
          prepareSchemeMedia(html, this.document, this.scheme.choice(), this.scheme.dark()),
        )
      : html;
    return this.sanitizer.bypassSecurityTrustHtml(prepared);
  });

  protected readonly viewerItems = signal<readonly LightboxItem[]>([]);
  protected readonly viewerIndex = signal(0);
  protected readonly viewerOpen = signal(false);

  constructor() {
    // In the browser, signal-driven HTML writes must finish before contact views and table wrappers are attached.
    // Server renders have no after-render phase, so the checked hook handles them below.
    afterRenderEffect(() => {
      const content = this.content();
      const choice = this.scheme.choice();
      const dark = this.scheme.dark();
      if (!this.server)
        untracked(() => {
          this.decorate(content);
          if (this.responsiveMedia()) updateSchemeMedia(this.body().nativeElement, choice, dark);
        });
    });
    // PendingTasks keeps SSR open until the lazy chunk and highlighting finish. TransferState lets hydration
    // reuse that exact markup synchronously, without a plain-code intermediate frame or another import.
    effect(() => {
      const source = this.sanitized();
      untracked(() => {
        if (this.highlighting.cached(source) !== undefined) return;
        const result = this.highlighting.highlight(source, this.document);
        if (result === undefined) return;
        this.pendingTasks.run(async () => {
          const value = await result;
          if (!this.destroyRef.destroyed && this.sanitized() === source) {
            this.highlighted.set({ source, value });
            // Finish the server view, including its contact and table decorators, before releasing PendingTasks.
            if (this.server) {
              this.changeDetector.detectChanges();
              this.decorate(this.content());
            }
          }
        });
      });
    });
    this.destroyRef.onDestroy(() => {
      this.release();
      this.listener?.();
    });
    // browser only: a click handler in the template would need a key handler and focus for the lint rules, and the
    // links themselves are the keyboard path (Enter on a focused link fires the same click)
    afterNextRender(() => {
      const body = this.body().nativeElement;
      this.hydrated = true;
      this.decodeInline(body);
      const onClick = (event: MouseEvent): void => this.onBodyClick(event);

      body.addEventListener('click', onClick);
      this.listener = (): void => body.removeEventListener('click', onClick);
    });
  }

  /** Runs after Angular has written the markup (`[innerHTML]`), on the server too, and again for a new string. */
  public ngAfterViewChecked(): void {
    if (this.server) this.decorate(this.content());
  }

  private decorate(content: SafeHtml): void {
    const body = this.body().nativeElement;
    // A checked hook can observe a new signal before its innerHTML write. Node identity also detects that later write.
    if (content === this.rendered && body.lastChild === this.renderedNode) {
      return;
    }

    this.rendered = content;
    this.release();

    const blocks = new Set<Element>();

    this.scrollTables(body);
    const pairs = legalContactPairs(
      body,
      this.transloco.translate<string>('contact.channel.mobile'),
    );

    for (const span of Array.from(body.querySelectorAll('span.bx-contact[data-kind]'))) {
      const kind = span.getAttribute('data-kind');

      // an unknown kind stays what the API wrote: an empty span
      if (isContactKind(kind)) {
        blocks.add(this.block(span, body));
        if (!span.hasAttribute('data-parts')) {
          const pair = pairs.get(span);
          if (pair) this.replacePair(span, pair);
          else this.replace(span, kind);
        }
      }
    }

    // DOM level 1 calls only: the DOM of the server render (domino) has no `after` and no `append`
    blocks.forEach(block => body.insertBefore(this.noscript(), block.nextSibling));
    if (this.hydrated) this.decodeInline(body);
    this.renderedNode = body.lastChild;
  }

  /** Inline parts remain inert through SSR and hydration; no operator request is needed for editorial contacts. */
  private decodeInline(body: HTMLElement): void {
    for (const span of Array.from(body.querySelectorAll('span.bx-contact[data-parts]'))) {
      const kind = span.getAttribute('data-kind');

      if (kind !== 'email' && kind !== 'phone') continue;

      try {
        const value = decodeParts((span.getAttribute('data-parts') ?? '').split(','));
        const valid =
          kind === 'email'
            ? /^[^\s@:?]+@[^\s@:?]+\.[^\s@:?]+$/.test(value)
            : /^\+?[\d ()/.-]+$/.test(value);

        if (!valid) continue;
        const link = this.document.createElement('a');

        link.textContent = value;
        link.setAttribute('href', contactHref(kind, value));
        link.setAttribute('rel', 'noopener noreferrer');
        span.parentNode?.replaceChild(link, span);
      } catch {
        // Invalid masked data stays inert, just as an unavailable operator contact does.
      }
    }
  }

  /**
   * A plain click on the thumbnail of a gallery with `lightbox` (`figure.bx-post-image-lightbox > a`) opens the viewer
   * instead of following the link to the large rendition; modifier clicks and everything else keep the link. Without
   * JavaScript the link is all there is (issue 1254).
   */
  private onBodyClick(event: MouseEvent): void {
    const target = event.target;

    if (
      !(target instanceof Element) ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const link = target.closest('figure.bx-post-image-lightbox > a');
    const gallery = link?.closest('.bx-post-gallery-lightbox');

    if (!(link instanceof HTMLElement) || !gallery) {
      return;
    }

    const links = Array.from(gallery.querySelectorAll('figure.bx-post-image-lightbox > a'));

    event.preventDefault();
    // Safari does not focus a link on click; the dialog gives focus back to the element that had it
    link.focus();
    this.viewerItems.set(
      links.map(item => ({
        src: item.getAttribute('href') ?? '',
        alt: item.querySelector('img')?.getAttribute('alt') ?? '',
      })),
    );
    this.viewerIndex.set(links.indexOf(link));
    this.viewerOpen.set(true);
  }

  /** The child of the body that holds the element: the table, paragraph or list a contact link sits in. */
  private block(element: Element, body: HTMLElement): Element {
    let block = element;

    while (block.parentElement !== null && block.parentElement !== body) {
      block = block.parentElement;
    }

    return block;
  }

  /**
   * Every table sits in a named group that scrolls sideways when the table is wider than the text (WCAG 1.4.10 allows
   * this for data tables). A group, not a landmark: a text may hold several tables. It is a tab stop, so the keyboard
   * can scroll it (WCAG 2.1.1). DOM level 1 calls only.
   */
  private scrollTables(body: HTMLElement): void {
    const label = this.transloco.translate<string>('richText.tableRegion');

    for (const table of Array.from(body.querySelectorAll('table'))) {
      const parent = table.parentNode;

      if (parent === null || (parent as Element).classList?.contains('table-scroll')) {
        continue;
      }

      const region = this.document.createElement('div');

      region.setAttribute('class', 'table-scroll');
      region.setAttribute('role', 'group');
      region.setAttribute('tabindex', '0');
      region.setAttribute('aria-label', label);
      parent.insertBefore(region, table);
      region.appendChild(table);
    }
  }

  /** The note of the footer for visitors without JavaScript; text and address only, never markup of the API. */
  private noscript(): HTMLElement {
    const note = this.document.createElement('noscript');
    const paragraph = this.document.createElement('p');
    const link = this.document.createElement('a');

    const locale: Locale = this.locale();
    const path = localizeSegments(['contact'], locale);

    link.setAttribute('href', ['', locale, ...path].join('/'));
    link.textContent = this.transloco.translate<string>('contact.noscriptLink');
    paragraph.appendChild(
      this.document.createTextNode(`${this.transloco.translate<string>('contact.noscript')} `),
    );
    paragraph.appendChild(link);
    note.appendChild(paragraph);

    return note;
  }

  private replace(span: Element, kind: ContactKind): void {
    const host = this.document.createElement('bx-contact-link');
    const link = createComponent(ContactLink, {
      environmentInjector: this.environment,
      elementInjector: this.injector,
      hostElement: host,
    });

    span.replaceWith(host);
    link.setInput('kind', kind);
    this.application.attachView(link.hostView);
    link.changeDetectorRef.detectChanges();
    this.links.push(link);
  }

  private release(): void {
    this.links.splice(0).forEach(link => link.destroy());
  }

  private replacePair(span: Element, pair: LegalContactPair): void {
    const host = this.document.createElement('bx-public-contacts');
    const list = createComponent(PublicContacts, {
      environmentInjector: this.environment,
      elementInjector: this.injector,
      hostElement: host,
    });
    span.replaceWith(host);
    list.setInput('kinds', ['mobile', 'whatsapp']);
    list.setInput('rowKind', pair.kind);
    list.setInput('whatsapp', pair.whatsapp);
    list.setInput('valueOnly', true);
    this.application.attachView(list.hostView);
    list.changeDetectorRef.detectChanges();
    this.links.push(list);
  }
}

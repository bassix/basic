import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { RichText, SearchField } from '@basic/components';
import { AdminLanguage } from '@basic/features/admin-language';
import type { Locale } from '@basic/i18n';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideToc } from '../../../pages-default/styleguide/toc/styleguide-toc';
import { HIDDEN_CHAPTERS } from '../admin-modules';

import { headingSlug } from './heading-slug';

import de from '#handbook/de';
import en from '#handbook/en';
import es from '#handbook/es';
import fr from '#handbook/fr';
import it from '#handbook/it';
import nl from '#handbook/nl';
import pl from '#handbook/pl';

interface Chapter {
  readonly id: string;
  readonly title: string;
  readonly html: string;
  readonly parent?: string;
  readonly fallback?: string;
}

const handbooks: Record<Locale, readonly Chapter[]> = { de, en, es, fr, it, nl, pl };

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RichText, SearchField, StyleguideToc, TranslocoPipe],
  selector: 'bx-admin-help',
  host: { 'data-print-content': '', '(click)': 'follow($event)' },
  styleUrl: './admin-help.scss',
  templateUrl: './admin-help.html',
})
export class AdminHelp {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly hidden = inject(HIDDEN_CHAPTERS);
  private readonly params = toSignal(this.route.paramMap);
  private readonly fragment = toSignal(this.route.fragment);
  protected readonly locale = inject(AdminLanguage).locale;
  private readonly chapters = computed(() => {
    const hidden = this.hidden();
    return handbooks[this.locale()].filter(
      item => !hidden.has(item.id) && !(item.parent && hidden.has(item.parent)),
    );
  });
  protected readonly id = computed(() => this.params()?.get('chapter') ?? 'README');
  protected readonly chapter = computed(() => this.chapters().find(item => item.id === this.id()));
  protected readonly html = computed(() => {
    const html = this.chapter()?.html ?? '';
    if (!this.hidden().size) return html;
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    const contents = this.id() === 'README' ? body.querySelector('ul') : null;
    for (const link of body.querySelectorAll('a[href]')) {
      const match = chapterLink(link);
      if (!match || this.chapters().some(item => item.id === match.id)) continue;
      const row = link.closest('li');
      if (contents && row?.parentElement === contents) row.remove();
      else link.replaceWith(...link.childNodes);
    }
    return body.innerHTML;
  });
  protected readonly search = signal('');
  protected readonly pages = computed(() => {
    const query = this.search().trim().toLowerCase();
    const matches = this.chapters().filter(item => item.title.toLowerCase().includes(query));
    const visible = new Set(matches.flatMap(item => [item.id, item.parent]));
    return this.chapters()
      .filter(item => visible.has(item.id))
      .map(item => ({ key: item.id, path: item.id, sections: [], parent: item.parent }));
  });

  constructor() {
    afterRenderEffect(() => {
      const fragment = this.fragment();
      if (!fragment || !this.chapter()) return;
      const headings = this.host.nativeElement.querySelectorAll<HTMLHeadingElement>(
        'article :is(h2,h3,h4,h5,h6)',
      );
      for (const heading of headings) {
        if (headingSlug(heading.textContent) === fragment) {
          heading.tabIndex = -1;
          heading.scrollIntoView();
          heading.focus({ preventScroll: true });
          break;
        }
      }
    });
  }

  protected follow(event: MouseEvent): void {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !(event.target instanceof Element)
    )
      return;
    const link = event.target.closest('article a[href]');
    if (!link || link.hasAttribute('target') || link.hasAttribute('download')) return;
    const match = chapterLink(link);
    if (!match) return;
    event.preventDefault();
    void this.router.navigate(this.destination(match.id), { fragment: match.fragment });
  }

  protected readonly destination = (key: string): string[] =>
    key === 'README' ? ['/help'] : ['/help', key];
  protected readonly title = (key: string): string =>
    this.chapters().find(item => item.id === key)?.title ?? '';
}

function chapterLink(link: Element): { id: string; fragment?: string } | undefined {
  const match = /^\/admin\/help(?:\/([a-z][a-z0-9-]*))?(?:#(.*))?$/.exec(
    link.getAttribute('href') ?? '',
  );
  if (!match) return undefined;
  try {
    return { id: match[1] ?? 'README', fragment: match[2] && decodeURIComponent(match[2]) };
  } catch {
    return undefined;
  }
}

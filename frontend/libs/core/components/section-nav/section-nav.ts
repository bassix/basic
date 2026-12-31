import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  type ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationSkipped, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { filter } from 'rxjs';

import { keepInView, type SectionSpy, spySections } from '../section-spy/section-spy';

export interface SettingsSection {
  readonly id: string;
  readonly title: string;
  readonly changes: number;
  /** Name of the sections that belong together; wide layouts show it as a heading. */
  readonly group?: string;
}

let instances = 0;

@Component({
  selector: 'bx-section-nav',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  templateUrl: './section-nav.html',
  styleUrl: './section-nav.scss',
})
export class SectionNav {
  public readonly sections = input.required<readonly SettingsSection[]>();
  public readonly label = input.required<string>();
  protected readonly current = signal('');
  protected readonly prefix = `section-nav-${instances++}-`;
  /** Neighbours with the same group, in the order of the sections. */
  protected readonly groups = computed(() => {
    const groups: { title?: string; sections: SettingsSection[] }[] = [];
    for (const section of this.sections()) {
      const last = groups.at(-1);
      if (last && last.title === section.group) last.sections.push(section);
      else groups.push({ title: section.group, sections: [section] });
    }
    return groups;
  });
  private readonly nav = viewChild.required<ElementRef<HTMLElement>>('nav');
  private readonly document = inject(DOCUMENT);
  private readonly ids = computed(() => this.sections().map(s => s.id), {
    equal: (a, b) => a.join() === b.join(),
  });
  private readonly fragment = toSignal(inject(ActivatedRoute).fragment);
  /** Counts the requests for the address that is already open: the router skips them, the section must still open. */
  private readonly repeated = signal(0);
  private spy?: SectionSpy;
  private jumped = '';

  constructor() {
    inject(Router)
      .events.pipe(
        filter(event => event instanceof NavigationSkipped),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        this.jumped = '';
        this.repeated.update(count => count + 1);
      });
    afterRenderEffect(() => {
      this.current();
      this.groups();
      const nav = this.nav().nativeElement;
      // Whoever moves through the list with the keyboard keeps the entry with the focus.
      const focused = nav.contains(this.document.activeElement)
        ? this.document.activeElement
        : null;
      keepInView(nav, focused ?? nav.querySelector('a[aria-current]'));
    });
    afterRenderEffect(cleanup => {
      const win = this.document.defaultView;
      if (!win) return;
      const targets = this.ids()
        .map(id => this.document.getElementById(id))
        .filter((el): el is HTMLElement => el !== null);
      this.spy = spySections(win, targets, id => this.current.set(id));
      // The page stays open when only the fragment changes, for example after a hit of the search.
      this.repeated();
      const anchor = targets.find(el => el.id === this.fragment());
      if (!anchor) this.jumped = '';
      else if (anchor.id !== this.jumped) this.jump(anchor.id);
      cleanup(() => this.spy?.stop());
    });
  }

  protected jump(id: string): void {
    this.jumped = id;
    this.spy?.pin(id);
    const target = this.document.getElementById(id);
    target?.scrollIntoView?.({ block: 'start' });
    target?.focus({ preventScroll: true });
  }
}

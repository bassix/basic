import { Overlay, type OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  ViewContainerRef,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
  type TemplateRef,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, UniqueId } from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

import {
  ADMIN_BADGE_MAX,
  type AdminNavBadge,
  type AdminNavHome,
  type AdminNavSlot,
} from './admin-nav-types';

/** What the pop-up beside the rail shows: the name and count of a home, or the home's entries. */
interface RailPop {
  readonly kind: 'tip' | 'flyout';
  readonly home: AdminNavHome;
  readonly trigger: HTMLElement;
}

/** The gap in px between the rail and its pop-up. */
const POP_OFFSET = 8;

/** How long the name beside the rail stays after the pointer left the icon, so it can be reached (WCAG 1.4.13). */
const TIP_GRACE_MS = 200;
/** The space the pop-up keeps to the edge of the viewport, in px. */
const POP_MARGIN = 8;

/**
 * The navigation of the admin layout (spec 4.1 and 4.2), in the sidebar and in the drawer: one home per module in two
 * slots, with no group heading. A home with entries is a disclosure button; a home without entries is a link. Counts
 * are number pills with their word in the tooltip and in an sr-only description; a closed home shows the sum of its
 * entries. On the rail (icons only) a count is a bubble on the icon, hovering or focusing a home shows its name and
 * count, and activating it opens a flyout with its entries. Both pop-ups sit in a CDK overlay, so the scrolling list
 * never clips them. The foot slot sits after the work slot; the host is the one scroll container, and the foot stays at
 * the bottom edge while everything fits. It knows no routes or storage: the layout passes the homes (the current page
 * is marked on them), which are open, and hears when one is toggled.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-rail]': "rail() ? '' : null" },
  imports: [Icon, NgTemplateOutlet, RouterLink, TranslocoPipe],
  selector: 'bx-admin-nav',
  styleUrls: ['./admin-nav.scss', './admin-nav-rail.scss'],
  templateUrl: './admin-nav.html',
})
export class AdminNav {
  public readonly navigation = input.required<readonly AdminNavHome[]>();
  /** The ids of the open homes. */
  public readonly open = input<ReadonlySet<string>>(new Set());
  /** Icons only: a home opens a flyout instead of its list. */
  public readonly rail = input(false);
  /** Tells the layout apart in the ids of the lists: the sidebar and the drawer both exist. */
  public readonly place = input.required<string>();

  public readonly toggled = output<string>();
  /** The focus was in a pop-up that closed because its home is no longer shown: the layout gives it a new place. */
  public readonly orphaned = output<void>();

  protected readonly uid = inject(UniqueId).next('bx-admin-nav');
  protected readonly pop = signal<RailPop | null>(null);

  private readonly document = inject(DOCUMENT);
  private readonly overlay = inject(Overlay);
  private readonly viewContainer = inject(ViewContainerRef);
  private readonly popup = viewChild.required<TemplateRef<unknown>>('popup');
  private readonly injector = inject(Injector);
  private ref: OverlayRef | undefined;
  private tipTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.keepTip();
      this.ref?.dispose();
    });
    // a pop-up belongs to its home on the rail: it closes when the home is no longer shown (the sidebar is hidden
    // below the rail's range, or the home is gone from the page), whatever the width does
    const view = this.document.defaultView;
    const resized = (): void => {
      const trigger = this.pop()?.trigger;

      if (
        trigger !== undefined &&
        (!trigger.isConnected || trigger.getClientRects().length === 0)
      ) {
        this.closeKeepingFocus();
      }
    };

    view?.addEventListener('resize', resized);
    inject(DestroyRef).onDestroy(() => view?.removeEventListener('resize', resized));
    // a flyout belongs to the rail: it closes when the rail turns into the full sidebar (and back)
    effect(() => {
      this.rail();
      untracked(() => this.closeKeepingFocus());
    });
    // a tip and a flyout show their home as it is: a count or an entry that comes or goes changes it, and it is
    // placed again; the pop-up of a home that is gone closes
    effect(() => {
      const homes = this.navigation();

      untracked(() => {
        const pop = this.pop();

        if (pop === null) return;
        const fresh = homes.find(home => home.id === pop.home.id);

        // the home of an open tip or flyout is gone: nothing is left to show
        if (fresh === undefined) {
          this.closeKeepingFocus(true);
          return;
        }
        this.pop.set({ ...pop, home: fresh });
        afterNextRender(() => this.ref?.updatePosition(), { injector: this.injector });
      });
    });
  }

  protected homesOf(slot: AdminNavSlot): readonly AdminNavHome[] {
    return this.navigation().filter(home => home.slot === slot);
  }

  protected badgeId(key: string): string {
    return `${this.uid}-${this.place()}-badge-${key.replace(/\W+/g, '-')}`;
  }

  protected listId(home: AdminNavHome): string {
    return `${this.uid}-${this.place()}-${home.id}`;
  }

  protected badgeText(count: number): string {
    return count > ADMIN_BADGE_MAX ? `${ADMIN_BADGE_MAX}+` : String(count);
  }

  /** The count of a home while it is closed or on the rail: the sum of its entries', error first. */
  protected rolledUp(home: AdminNavHome): AdminNavBadge | undefined {
    const shown = home.links
      .flatMap(link => (link.badge && link.badge.count > 0 ? [link.badge] : []))
      .sort((a, b) => Number(b.tone === 'error') - Number(a.tone === 'error'));

    return shown.length === 0
      ? undefined
      : {
          count: shown.reduce((sum, badge) => sum + badge.count, 0),
          tone: shown[0]?.tone ?? 'info',
          text: shown.map(badge => badge.text).join(', '),
        };
  }

  /** The text beside a home on the rail: its name and what its count says ("Comments · 4 waiting"). */
  protected tipText(home: AdminNavHome): string {
    const rolled = this.rolledUp(home);

    return rolled === undefined ? home.label : `${home.label} · ${rolled.text}`;
  }

  protected flyoutFor(home: AdminNavHome): boolean {
    const pop = this.pop();

    return pop?.kind === 'flyout' && pop.home.id === home.id;
  }

  /** The button of a home: a list that opens in place, or on the rail a flyout. */
  protected activate(home: AdminNavHome, event: Event): void {
    if (!this.rail()) {
      this.toggled.emit(home.id);

      return;
    }

    if (this.flyoutFor(home)) {
      this.closeFlyout(true);
    } else {
      this.show('flyout', home, event.currentTarget as HTMLElement);
    }
  }

  protected showTip(home: AdminNavHome, event: Event): void {
    if (this.rail() && this.pop()?.kind !== 'flyout') {
      this.show('tip', home, event.currentTarget as HTMLElement);
    }
  }

  /**
   * The name beside a rail icon goes when the pointer left both the icon and the name, after a short grace so the
   * pointer can cross the gap and rest on the name (hoverable, WCAG 1.4.13); a focus that left goes at once.
   */
  protected hideTip(now = false): void {
    this.keepTip();
    if (this.pop()?.kind !== 'tip') return;

    if (now) this.close();
    else this.tipTimer = setTimeout(() => this.hideTip(true), TIP_GRACE_MS);
  }

  /** The pointer is on the icon or on the name: it stays. */
  protected keepTip(): void {
    clearTimeout(this.tipTimer);
    this.tipTimer = undefined;
  }

  /**
   * A link of the flyout was chosen: the flyout closes and the focus goes back to the home that opened it, so it is
   * never lost with the removed link (a view change inside one page, such as another list of Newsletter, keeps the
   * address of the page); a changed page then takes the focus for its heading, as after any navigation.
   */
  protected linkChosen(): void {
    if (this.pop() !== null) this.closeFlyout(true);
  }

  /**
   * Tab leaves the flyout in the order of the rail: after its last link it closes and the focus is the home's, so the
   * browser's Tab moves on to the next home; Shift+Tab before its first link goes back to the home.
   */
  protected flyoutKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || this.ref === undefined) return;

    const links = Array.from(this.ref.overlayElement.querySelectorAll<HTMLElement>('a'));
    const at = event.target;

    if (event.shiftKey && at === links[0]) {
      event.preventDefault();
      this.closeFlyout(true);
    } else if (!event.shiftKey && at === links.at(-1)) {
      this.closeFlyout(true);
    }
  }

  /** Focus left the flyout for somewhere else than its button: it closes. */
  protected flyoutFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    const pop = this.pop();

    if (pop === null || !(next instanceof Node)) return;
    if (!this.ref?.overlayElement.contains(next) && !pop.trigger.contains(next)) this.close();
  }

  /** Closes the flyout; `restore` hands the focus back to the button that opened it. */
  protected closeFlyout(restore: boolean): void {
    const trigger = this.pop()?.trigger;

    this.close();
    if (restore) trigger?.focus();
  }

  private show(kind: RailPop['kind'], home: AdminNavHome, trigger: HTMLElement): void {
    this.keepTip();
    this.pop.set({ kind, home, trigger });
    const ref = this.ref ?? this.create();

    // The name sits beside the centre of the home; the flyout starts at the top of its home and, near the bottom of the
    // viewport, is pushed up and scrolls inside when it is still too tall, so every entry stays reachable.
    const flyout = kind === 'flyout';

    ref.updatePositionStrategy(
      this.overlay
        .position()
        .flexibleConnectedTo(trigger)
        .withPositions([
          {
            originX: 'end',
            originY: flyout ? 'top' : 'center',
            overlayX: 'start',
            overlayY: flyout ? 'top' : 'center',
            offsetX: POP_OFFSET,
          },
        ])
        .withFlexibleDimensions(flyout)
        .withPush(true)
        .withViewportMargin(POP_MARGIN),
    );

    if (!ref.hasAttached()) {
      ref.attach(new TemplatePortal(this.popup(), this.viewContainer));
    }

    ref.updatePosition();

    // The tip of a home turns into the flyout on the next render: the position decided now was for the small
    // name, so it is decided again for the content that is shown, however the flyout was opened.
    afterNextRender(
      () => {
        ref.updatePosition();
        if (flyout) ref.overlayElement.querySelector<HTMLElement>('a')?.focus();
      },
      { injector: this.injector },
    );
  }

  private create(): OverlayRef {
    const ref = this.overlay.create({
      panelClass: 'bx-admin-rail-pop',
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
    });

    ref.keydownEvents().subscribe(event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (this.pop()?.kind === 'tip') this.close();
        else this.closeFlyout(true);
      }
    });
    ref.outsidePointerEvents().subscribe(event => {
      const target = event.target;

      if (
        this.pop()?.kind === 'flyout' &&
        !(target instanceof Node && this.pop()?.trigger.contains(target))
      ) {
        this.closeFlyout(false);
      }
    });
    this.ref = ref;

    return ref;
  }

  /**
   * Closes a pop-up whose home changed its place or disappeared. When the focus was in the pop-up it never falls to the
   * page body: it goes back to the home, or, where the home is not shown any more, to the layout (`orphaned`).
   */
  private closeKeepingFocus(homeGone = false): void {
    const trigger = this.pop()?.trigger;
    const focused = this.ref?.overlayElement.contains(this.document.activeElement) ?? false;

    this.close();
    if (!focused || trigger === undefined) return;
    if (!homeGone && trigger.isConnected && trigger.getClientRects().length > 0) trigger.focus();
    else this.orphaned.emit();
  }

  private close(): void {
    this.ref?.detach();
    this.pop.set(null);
  }
}

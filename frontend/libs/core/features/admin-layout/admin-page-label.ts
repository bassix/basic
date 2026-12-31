import {
  Injectable,
  signal,
  TemplateRef,
  Directive,
  effect,
  input,
  DestroyRef,
  inject,
  InjectionToken,
  ViewContainerRef,
} from '@angular/core';
import { type BadgeTone } from '@basic/components';

export interface AdminPageStatus {
  readonly label: string;
  readonly tone: BadgeTone;
}

/**
 * The label of the current page when its title is data, such as the subject of a contact request: the frame shows it
 * instead of the static title key as heading and document title. A page sets it while it is
 * open and clears it when it closes.
 */
@Injectable({ providedIn: 'root' })
export class AdminPageLabel {
  private readonly currentStatus = signal<AdminPageStatus | null>(null);
  public readonly status = this.currentStatus.asReadonly();

  public setStatus(status: AdminPageStatus | null): void {
    this.currentStatus.set(status);
  }

  private readonly current = signal<string | null>(null);
  private readonly currentMeta = signal<string | null>(null);
  private readonly currentActions = signal<TemplateRef<unknown> | null>(null);
  private readonly known = signal<Readonly<Record<string, string>>>({});

  public readonly value = this.current.asReadonly();
  public readonly meta = this.currentMeta.asReadonly();
  public readonly actions = this.currentActions.asReadonly();

  /**
   * What the open page knows about itself and the address does not say, such as the kind of the content item an editor
   * has loaded (`{ kind: 'post' }`): the navigation counts it like a query parameter, so the entry of that kind is the
   * current one. Empty until the page knows.
   */
  public readonly facts = this.known.asReadonly();

  public setFacts(facts: Readonly<Record<string, string>>): void {
    this.known.set(facts);
  }

  public set(label: string | null): void {
    this.current.set(label);
  }

  public setMeta(meta: string | null): void {
    this.currentMeta.set(meta);
  }

  public setActions(actions: TemplateRef<unknown> | null): void {
    this.currentActions.set(actions);
  }
}

export const ADMIN_PAGE_FRAME = new InjectionToken<boolean>('Admin page frame');

/** Route-owned templates retain their bindings when the frame places them beside the heading. */
@Directive({ selector: 'ng-template[bxAdminPageActions]' })
export class AdminPageActions {
  public readonly bxAdminPageMeta = input<string | null>(null);
  public readonly bxAdminPageStatus = input<AdminPageStatus | null>(null);

  constructor() {
    const template = inject(TemplateRef<unknown>);
    if (!inject(ADMIN_PAGE_FRAME, { optional: true })) {
      // Standalone consumers without a frame render the controls at their declaration.
      inject(ViewContainerRef).createEmbeddedView(template);
    }
    const label = inject(AdminPageLabel);
    label.setActions(template);
    effect(() => {
      if (label.actions() !== template) return;
      label.setMeta(this.bxAdminPageMeta());
      label.setStatus(this.bxAdminPageStatus());
    });
    inject(DestroyRef).onDestroy(() => {
      if (label.actions() !== template) return;
      label.setActions(null);
      label.setMeta(null);
      label.setStatus(null);
    });
  }
}

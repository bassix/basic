import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  AccordionItem,
  Button,
  type BreadcrumbItem,
  Navigation,
  type NavigationItem,
  PageHead,
} from '@basic/components';
import { TranslocoPipe } from '@jsverse/transloco';

/** Route-section frame only: no fetching or authentication. Hidden navigation is absent from the accessibility tree. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(click)': 'select($event)' },
  imports: [AccordionItem, Button, Navigation, NgTemplateOutlet, PageHead, TranslocoPipe],
  selector: 'bx-account-layout',
  templateUrl: './account-layout.html',
  styleUrl: './account-layout.scss',
})
export class AccountLayout {
  public readonly heading = input.required<string>();
  public readonly breadcrumbs = input<readonly BreadcrumbItem[]>([]);
  public readonly navigation = input<readonly NavigationItem[]>([]);
  protected readonly expanded = signal(false);
  private readonly head = viewChild(PageHead);

  protected select(event: MouseEvent): void {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest('.disclosure a');
    if (!link) return;
    this.expanded.set(false);
    if (link.matches('[aria-current="page"]')) this.head()?.focus();
  }
  public readonly lead = input('');
  public readonly level = input<1 | 2>(1);
  public readonly signOut = output<void>();
}

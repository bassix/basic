import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { Icon } from '../icon/icon';
import { type IconName } from '../icon/icons';

export interface ListItem {
  /** Main text of the row. */
  readonly title: string;
  /** Second line, such as a description. */
  readonly text?: string;
  /** Text at the end of the row, already formatted (a date, an amount). */
  readonly meta?: string;
  /** Decorative icon at the start of the row. */
  readonly icon?: IconName;
}

/**
 * A list of rows: a title, an optional second line, a decorative icon and text at the end. It is a real `ul` (or `ol`
 * with `ordered`), so a screen reader announces "list, 3 items"; `role="list"` keeps that in Safari, which drops the
 * list role when the bullets are removed. Rows are separated by space, not by lines. An empty list is the owner's
 * decision: show `bx-empty-state` instead.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, NgTemplateOutlet],
  selector: 'bx-list',
  styleUrl: './list.scss',
  templateUrl: './list.html',
})
export class List {
  public readonly items = input.required<readonly ListItem[]>();
  public readonly ordered = input(false);
  /** Accessible name of the list; leave it out when a heading right above names it. */
  public readonly label = input<string>();
}

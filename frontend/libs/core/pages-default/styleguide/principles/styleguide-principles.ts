import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { StyleguideSection } from '../section/styleguide-section';

/** The seven principles of design/principles.md, in their order. */
export const PRINCIPLES = [
  'scale',
  'space',
  'statement',
  'color',
  'motion',
  'access',
  'schemes',
] as const;

/** The items of design/ui-checklist.md, in their order. */
export const CHECKLIST = [
  'edge',
  'sticky',
  'documentNav',
  'close',
  'urls',
  'phone',
  'labels',
  'values',
  'notes',
  'passwords',
  'wide',
  'examples',
  'hints',
  'motion',
] as const;

/** Principles: the rules of design/principles.md in short and the UI checklist that every change is checked against. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StyleguideSection, TranslocoPipe],
  selector: 'bx-styleguide-principles',
  styleUrl: './styleguide-principles.scss',
  templateUrl: './styleguide-principles.html',
})
export class StyleguidePrinciples {
  protected readonly principles = PRINCIPLES;
  protected readonly checklist = CHECKLIST;
  protected readonly principlesCode =
    `Source: design/principles.md (rule, example and counterexample of each principle)`;
  protected readonly checklistCode =
    `Source: design/ui-checklist.md (at most 15 items; a new lesson replaces the weakest)`;
}

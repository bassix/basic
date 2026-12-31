import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon, type IconName } from '@basic/components';

/** One line of the hero checklist: a text and an optional icon (default `check_circle`). */
export interface HeroChecklistItem {
  readonly label: string;
  readonly icon?: IconName;
}

/**
 * Template of the hero section: the first thing a page shows. It has only slots and no content of its own:
 * `heading` (the page heading, a real `h1` unless `level` says `h2` or `h3`), `text` (a line below it), `actions`
 * (buttons or links), `media` (an image or an illustration) and `background` (a photo behind the whole section,
 * usually `<bx-picture fit="cover" [priority]="true">`; a scrim keeps the text readable and the section takes a
 * minimum height). Optional additions for a designed build-out: `eyebrow` (a short line above the heading), `badge`
 * (a `bx-badge` or a label above it) and the `checklist` input (lines with an icon below the text). A slot that stays
 * empty takes no space, and without them the output is unchanged. The greeting itself belongs to the page.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, NgTemplateOutlet],
  selector: 'bx-hero-section',
  styleUrl: './hero-section.scss',
  templateUrl: './hero-section.html',
})
export class HeroSection {
  /** Level of the heading: 1 on a page of its own, lower where the page already has its `h1`. */
  public readonly level = input<1 | 2 | 3>(1);
  /** Accessible name of the heading when its slot holds more than text (a button beside the name). */
  public readonly headingLabel = input<string>();
  /** Lines with an icon below the text (the selling points of a landing page); empty by default. */
  public readonly checklist = input<readonly HeroChecklistItem[]>([]);
}

import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { Button } from '@basic/components';
import { AccountLayout, ContentSection, HeroSection, Tile, TileGrid } from '@basic/templates';
import { TranslocoPipe } from '@jsverse/transloco';

import { injectLocale } from '../locale';
import { StyleguideNotes } from '../notes/styleguide-notes';
import { StyleguideSection } from '../section/styleguide-section';

const notes = (part: string, keys: readonly string[]): string[] =>
  keys.map(key => `styleguide.templates.notes.${part}.${key}`);

/** Templates: hero section, content section (text left and right) and tile grid (R-22-12). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AccountLayout,
    Button,
    ContentSection,
    HeroSection,
    StyleguideNotes,
    StyleguideSection,
    Tile,
    TileGrid,
    TranslocoPipe,
  ],
  selector: 'bx-styleguide-templates',
  styleUrl: './styleguide-templates.scss',
  templateUrl: './styleguide-templates.html',
})
export class StyleguideTemplates {
  /** A short and a 12-character name: the hero must show both on one screen without overflow (R-22-12). */
  protected readonly names = [
    { name: 'Ada', key: 'short' },
    { name: 'Maximiliano1', key: 'long' },
  ] as const;
  protected readonly sides = ['left', 'right'] as const;
  protected readonly tiles = [
    { id: 'news', icon: 'info' },
    { id: 'contact', icon: 'inbox' },
    { id: 'admin', icon: 'check_circle' },
  ] as const;
  /** The demo link points to this page, so a click never leaves the style guide. */
  protected readonly accountCode =
    '<bx-account-layout [heading]="heading" [navigation]="sections" [breadcrumbs]="breadcrumbs">…</bx-account-layout>';
  protected readonly page = computed(() => `/${this.locale()}/styleguide/templates`);

  protected readonly heroNotes = notes('hero', ['slots', 'heading', 'empty']);
  protected readonly contentNotes = notes('content', ['order', 'heading', 'media']);
  protected readonly tileNotes = notes('tiles', ['list', 'link', 'hover']);

  protected readonly heroCode = `<bx-hero-section [level]="2">
  <span heading>Ada</span>
  <span text>A short line below the heading.</span>
  <bx-button actions>Primary action</bx-button>
</bx-hero-section>`;
  protected readonly contentCode = `<bx-content-section textSide="right">
  <span heading>Pages are code</span>
  <span text>Every page is a component.</span>
  <div media>…</div>
</bx-content-section>`;
  protected readonly tileCode = `<bx-tile-grid>
  <bx-tile icon="info" heading="News" href="/en/news" linkLabel="Read more">Latest posts</bx-tile>
  <bx-tile icon="inbox" heading="Contact">Write to us</bx-tile>
  <bx-tile icon="check_circle" heading="Admin" href="/en/admin" linkLabel="Open">Manage</bx-tile>
</bx-tile-grid>`;

  private readonly locale = injectLocale();
}

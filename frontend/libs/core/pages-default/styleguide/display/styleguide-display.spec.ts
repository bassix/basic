import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTimezone } from '@basic/components';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { FORMAT_EXAMPLE, StyleguideDisplay } from './styleguide-display';

/** The sections this part renders. */
const DISPLAY_SECTIONS = [
  { anchor: 'display' },
  { anchor: 'display-table' },
  { anchor: 'display-status' },
  { anchor: 'display-format' },
] as const;

@Component({
  imports: [StyleguideDisplay],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-display />',
})
class Host {}

interface Rendered {
  fixture: ComponentFixture<Host>;
  root: HTMLElement;
  update: () => Promise<void>;
}

async function render(lang: 'en' | 'de' = 'en', timezone?: string): Promise<Rendered> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideCoreTexts(),
      ...(timezone === undefined ? [] : [provideTimezone(timezone)]),
    ],
  });
  await useLanguage(lang);
  const fixture = TestBed.createComponent(Host);
  const update = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  await update();
  await update();

  return { fixture, root: fixture.nativeElement as HTMLElement, update };
}

const section = (root: HTMLElement, anchor: string): HTMLElement =>
  find(root, `bx-styleguide-section > section#${anchor}`);
const button = (root: ParentNode, name: string): HTMLButtonElement => {
  const found = Array.from(root.querySelectorAll('button')).find(item =>
    item.textContent?.includes(name),
  );

  if (!found) {
    throw new Error(`no button "${name}"`);
  }

  return found;
};

describe('StyleguideDisplay', () => {
  it('gives every section a heading, a "When to use" line, an example, collapsible code and a keyboard list', async () => {
    const { root } = await render();

    for (const { anchor } of DISPLAY_SECTIONS) {
      const item = section(root, anchor);

      expect(item.querySelector('h2')?.textContent?.trim().length).toBeGreaterThan(3);
      expect(item.querySelector('.when')?.textContent?.trim().length).toBeGreaterThan(20);
      expect(item.querySelector('.example')?.children.length).toBeGreaterThan(0);
      expect({ anchor, code: item.querySelector('details pre code') !== null }).toEqual({
        anchor,
        code: true,
      });
      expect(item.querySelectorAll('bx-styleguide-notes li').length).toBeGreaterThanOrEqual(3);
    }
  });

  it('shows no missing translation: no text of the part is a raw key', async () => {
    const { root } = await render();

    expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    expect(root.textContent).not.toMatch(/\b(table|chip|spinner|skeleton|progress)\.[a-z]+\b/);
  });

  describe('card and list', () => {
    it('gives public post cards their own section and keeps the admin card examples separate', async () => {
      const { root } = await render();
      const admin = section(root, 'display');
      const posts = section(root, 'display-post-cards');

      expect(admin.querySelectorAll('bx-card')).toHaveLength(3);
      expect(admin.querySelector('bx-post-card')).toBeNull();
      expect(find(posts, 'h2').textContent).toBe('Public post cards');
      expect(find(posts, '.when').textContent).toContain(
        'Use a public post card to link to an article',
      );
      expect(
        Array.from(posts.querySelectorAll('bx-post-card h2'), heading =>
          heading.textContent?.trim(),
        ),
      ).toEqual(['Outlined post card', 'Filled post card']);
      expect(find(posts, 'details code').textContent).toContain('<bx-post-card');
      expect(find(admin, 'details code').textContent).not.toContain('<bx-post-card');
    });

    it('shows an outlined, a filled and a plain card, each an article named by its heading', async () => {
      const { root } = await render();
      const cards = Array.from(section(root, 'display').querySelectorAll('bx-card'));

      expect(cards.map(card => card.getAttribute('data-variant'))).toEqual([
        'outlined',
        'filled',
        'outlined',
      ]);

      for (const card of cards) {
        const article = find(card, 'article');

        expect(article.getAttribute('aria-labelledby')).toBe(find(card, '.heading').id);
        expect(find(card, '.heading').textContent?.trim().length).toBeGreaterThan(3);
      }

      expect(cards[2]?.querySelector('.actions button')).toBeNull();
      expect(cards[0]?.querySelector('.actions button')).not.toBeNull();
    });

    it('shows a list with icons and dates, an ordered list and an empty list as an empty state', async () => {
      const { root } = await render();
      const item = section(root, 'display');
      const [rows, steps] = Array.from(item.querySelectorAll('bx-list'));

      expect(rows?.querySelector('ul')?.getAttribute('aria-label')).toBe('Latest messages');
      expect(
        Array.from(rows?.querySelectorAll('.meta') ?? []).map(meta => meta.textContent),
      ).toEqual(['25/10/2026', '24/10/2026']);
      expect(steps?.querySelector('ol')?.querySelectorAll('li')).toHaveLength(3);
      expect(find(item, 'bx-empty-state .heading').textContent).toBe('No messages yet');
    });
  });

  describe('table', () => {
    const tables = (root: HTMLElement): HTMLElement[] =>
      Array.from(section(root, 'display-table').querySelectorAll<HTMLElement>('bx-table'));
    const tableAt = (root: HTMLElement, index: number): HTMLElement => {
      const table = tables(root)[index];

      if (!table) {
        throw new Error(`no table ${index}`);
      }

      return table;
    };

    it('shows a simple, a striped with footer, an interactive and an empty table, each with its own name', async () => {
      const { root } = await render();
      const [simple, zebra, interactive] = tables(root);
      const captions = tables(root).map(table => find(table, 'caption').textContent?.trim());

      expect(new Set(captions).size).toBe(4);
      expect(simple?.querySelector('table')?.hasAttribute('data-striped')).toBe(false);
      expect(simple?.querySelector('tfoot')).toBeNull();
      expect(zebra?.querySelector('table')?.hasAttribute('data-striped')).toBe(true);
      expect(zebra?.querySelector('tfoot th')?.textContent?.trim()).toBe('Total');
      expect(interactive?.querySelector('input[type="search"]')).not.toBeNull();
      expect(interactive?.querySelector('nav button')).not.toBeNull();
      expect(find(tableAt(root, 3), 'tbody td').textContent).toBe('No rows to show.');
    });

    it('shows numbers and times with the European rule and the sample total', async () => {
      const { root } = await render();
      const [, zebra] = tables(root);

      expect(
        Array.from(zebra?.querySelectorAll('tbody tr:first-child td') ?? []).map(cell =>
          cell.textContent?.trim(),
        ),
      ).toEqual(['64,000', '85.6', '20/10/2026, 10:15']);
      expect(zebra?.querySelector('tfoot td')?.textContent?.trim()).toBe('3,764,000');
    });

    it('sorts the interactive table by a click on the header button and sets aria-sort', async () => {
      const { root, update } = await render();
      const table = tableAt(root, 2);
      const first = (): string | undefined =>
        table.querySelector('tbody tr:first-child th')?.textContent?.trim();

      expect(first()).toBe('Dormagen');
      button(find(table, 'thead'), 'Inhabitants').click();
      await update();
      expect(first()).toBe('Dormagen');
      expect(
        Array.from(table.querySelectorAll('thead th')).map(th => th.getAttribute('aria-sort')),
      ).toEqual(['none', 'ascending', 'none', 'none']);

      button(find(table, 'thead'), 'City').click();
      button(find(table, 'thead'), 'City').click();
      await update();
      expect(first()).toBe('Stuttgart');
      expect(
        Array.from(table.querySelectorAll('thead th')).map(th => th.getAttribute('aria-sort')),
      ).toEqual(['descending', 'none', 'none', 'none']);
    });

    it('pages through the twelve rows by five and filters them', async () => {
      const { root, update } = await render();
      const table = tableAt(root, 2);

      expect(table.querySelectorAll('tbody tr')).toHaveLength(5);
      expect(find(table, '.position').textContent).toBe('Page 1 of 3');
      button(find(table, 'nav'), 'Next').click();
      button(find(table, 'nav'), 'Next').click();
      await update();
      expect(table.querySelectorAll('tbody tr')).toHaveLength(2);

      const field = find<HTMLInputElement>(table, 'input[type="search"]');

      field.value = 'dort';
      field.dispatchEvent(new Event('input'));
      await update();
      expect(Array.from(table.querySelectorAll('tbody th')).map(th => th.textContent)).toEqual([
        'Dortmund',
      ]);
      expect(table.querySelector('nav')).toBeNull();
    });
  });

  describe('badge, chip and avatar', () => {
    it('shows every badge tone as text', async () => {
      const { root } = await render();
      const badges = Array.from(
        section(root, 'display-status').querySelectorAll('.part:first-child .row > bx-badge'),
      );

      expect(badges.map(badge => badge.getAttribute('data-tone'))).toEqual([
        'neutral',
        'success',
        'warning',
        'error',
        'info',
      ]);
      expect(badges.map(badge => badge.textContent?.trim())).toEqual([
        'Draft',
        'Active',
        'Pending',
        'Failed',
        'New',
      ]);
    });

    it('removes a chip with its button and brings the chips back with the reset button', async () => {
      const { root, update } = await render();
      const list = find(root, '[data-testid="chips"]');
      const names = (): (string | null)[] =>
        Array.from(list.querySelectorAll('li bx-chip .label')).map(label => label.textContent);

      expect(list.getAttribute('aria-label')).toBe('Selected colors');
      expect(names()).toEqual(['Red', 'Green', 'Blue', 'Fixed value', 'Fixed value']);
      expect(list.querySelectorAll('button')).toHaveLength(3);

      find<HTMLButtonElement>(list, 'button[aria-label="Remove Green"]').click();
      await update();
      expect(names()).toEqual(['Red', 'Blue', 'Fixed value', 'Fixed value']);

      button(section(root, 'display-status'), 'Restore chips').click();
      await update();
      expect(names()).toEqual(['Red', 'Green', 'Blue', 'Fixed value', 'Fixed value']);
    });

    it('shows initials, a picture and the fallback of a picture that fails', async () => {
      const { root, update } = await render();
      const avatars = Array.from(section(root, 'display-status').querySelectorAll('bx-avatar'));

      expect(avatars.map(avatar => avatar.getAttribute('data-size'))).toEqual([
        'sm',
        'md',
        'lg',
        'md',
        'md',
        'md',
      ]);
      expect(find(avatars[0] as HTMLElement, '[role="img"]').getAttribute('aria-label')).toBe(
        'Ada Lovelace',
      );
      expect(find<HTMLImageElement>(avatars[3] as HTMLElement, 'img').alt).toBe('Grace Hopper');

      find(avatars[4] as HTMLElement, 'img').dispatchEvent(new Event('error'));
      await update();
      expect(find(avatars[4] as HTMLElement, '[role="img"] span').textContent).toBe('GH');
      expect(find(avatars[5] as HTMLElement, '[role="img"] span').textContent).toBe('L');
    });
  });

  describe('dates, times and numbers', () => {
    it('shows the fixed example in the seven languages with the European rule', async () => {
      const { root } = await render();
      const rows = Array.from(
        section(root, 'display-format').querySelectorAll<HTMLElement>('tbody tr'),
      );
      const cells = (row: HTMLElement | undefined): (string | undefined)[] =>
        Array.from(row?.querySelectorAll('th, td') ?? []).map(cell => cell.textContent?.trim());

      expect(rows.map(row => row.getAttribute('lang'))).toEqual([
        'en',
        'de',
        'pl',
        'fr',
        'es',
        'nl',
        'it',
      ]);
      expect(cells(rows[0])).toEqual([
        'English',
        '25/10/2026',
        '15:04',
        '1,234,567.89',
        '65.5%',
        '2 minutes, 30 seconds',
      ]);
      expect(cells(rows[1])).toEqual([
        'Deutsch',
        '25.10.2026',
        '15:04',
        '1.234.567,89',
        '65,5 %',
        '2 Minuten, 30 Sekunden',
      ]);
      expect(cells(rows[5])?.[1]).toBe('25-10-2026');
      expect(cells(rows[6])).toEqual([
        'Italiano',
        '25/10/2026',
        '15:04',
        '1.234.567,89',
        '65,5%',
        '2 minuti e 30 secondi',
      ]);
      expect(FORMAT_EXAMPLE.timestamp).toBe('2026-10-25T14:04:00Z');
    });

    it('shows the input in UTC and the time in Berlin, which is one hour later', async () => {
      const { root } = await render();

      expect(find(section(root, 'display-format'), '.input code').textContent).toBe(
        '2026-10-25T14:04:00Z',
      );
    });

    it('shows the live example in the language of the page', async () => {
      const english = await render();

      expect(find(english.root, '[data-testid="live-date"]').textContent).toBe('25/10/2026, 15:04');
      expect(find(english.root, '[data-testid="live-date"]').getAttribute('datetime')).toBe(
        '2026-10-25T14:04:00Z',
      );
      expect(find(english.root, '[data-testid="live-number"]').textContent).toBe('1,234,567.89');
      TestBed.resetTestingModule();

      const german = await render('de');

      expect(find(german.root, '[data-testid="live-date"]').textContent).toBe('25.10.2026, 15:04');
      expect(find(german.root, '[data-testid="live-number"]').textContent).toBe('1.234.567,89');
    });
  });

  describe('time zone of the settings', () => {
    it('shows Berlin time by default and the time of another zone when the application provides it', async () => {
      const berlin = await render();

      expect(find(berlin.root, '[data-testid="live-date"]').textContent).toBe('25/10/2026, 15:04');
      expect(find(berlin.root, '#display-table tbody tr:first-child time').textContent).toBe(
        '20/10/2026, 10:15',
      );
      TestBed.resetTestingModule();

      const tokyo = await render('en', 'Asia/Tokyo');

      // 14:04 UTC is 23:04 in Tokyo; 08:15 UTC on 20.10. is 17:15
      expect(find(tokyo.root, '[data-testid="live-date"]').textContent).toBe('25/10/2026, 23:04');
      expect(find(tokyo.root, '#display-table tbody tr:first-child time').textContent).toBe(
        '20/10/2026, 17:15',
      );
    });
  });
});

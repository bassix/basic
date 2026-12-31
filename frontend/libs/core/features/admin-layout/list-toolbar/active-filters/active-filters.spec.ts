import { Component, CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';

import admin from '../../../../i18n/en/admin.json';
import french from '../../../../i18n/fr/admin.json';
import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { type ActiveFilter, ActiveFilters } from './active-filters';
import { choiceChip, dayChip, searchChip } from './filter-chips';

@Component({
  imports: [ActiveFilters],
  template: `<bx-list-filters><span class="opener"><button>Filters</button></span></bx-list-filters>
    <bx-active-filters
      [wide]="wide()"
      [filters]="filters()"
      (removed)="remove($event)"
      (cleared)="filters.set([])"
    />`,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
})
class List {
  protected readonly wide = signal(false);
  public readonly filters = signal<readonly ActiveFilter[]>([
    { key: 'status', name: 'Status', label: 'Draft' },
    { key: 'language', name: 'Language', label: 'German' },
  ]);
  protected remove(key: string): void {
    this.filters.update(filters => filters.filter(filter => filter.key !== key));
  }
  public everywhere(): void {
    this.wide.set(true);
  }
}

async function render(): Promise<{ fixture: ComponentFixture<List>; host: HTMLElement }> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(List);
  document.body.append(fixture.nativeElement as HTMLElement);
  await settle(fixture);
  return { fixture, host: find(fixture.nativeElement as HTMLElement, 'bx-active-filters') };
}
const chips = (host: HTMLElement): string[] =>
  Array.from(host.querySelectorAll('bx-chip'), chip => chip.textContent?.trim() ?? '');
const clear = (host: HTMLElement): HTMLElement => find(host, 'bx-button button');

describe('ActiveFilters', () => {
  it('names every filter that is set as a removable chip, with "Clear filters"', async () => {
    const { fixture, host } = await render();

    expect(chips(host)).toEqual(['Status: Draft', 'Language: German']);
    expect(find(host, '[role=group]').getAttribute('aria-label')).toBe('Active filters');
    find(host, 'button[aria-label="Remove Status: Draft"]').click();
    await settle(fixture);
    expect(chips(host)).toEqual(['Language: German']);
    clear(host).click();
    await settle(fixture);
    expect(host.textContent?.trim()).toBe('');
    expect(host.hasAttribute('data-shown')).toBe(false);
  });

  it('moves the focus from a removed chip to the next one and from the last one to the filters', async () => {
    const { fixture, host } = await render();
    for (const [label, next] of [
      ['Remove Status: Draft', 'Remove Language: German'],
      ['Remove Language: German', null],
    ] as const) {
      const button = find(host, `button[aria-label="${label}"]`);
      button.focus();
      button.click();
      await settle(fixture);
      const focused = document.activeElement;
      if (next) expect(focused?.getAttribute('aria-label')).toBe(next);
      else expect(focused?.textContent).toBe('Filters');
    }
  });

  it('is for the phone, unless the list or one filter has it at every width', async () => {
    const { fixture, host } = await render();
    const narrow = (): boolean[] =>
      Array.from(host.querySelectorAll('li'), item => item.classList.contains('narrow'));

    expect(host.getAttribute('data-shown')).toBe('phone');
    fixture.componentInstance.filters.update(filters => [
      ...filters,
      { key: 'post', name: 'Post', label: 'Garden', wide: true },
    ]);
    await settle(fixture);
    expect(host.getAttribute('data-shown')).toBe('all');
    expect(narrow()).toEqual([true, true, false, true]);
    fixture.componentInstance.everywhere();
    await settle(fixture);
    expect(narrow()).toEqual([false, false, false, false]);
  });

  // French sets a space before the colon; it never breaks there
  it('writes the colon as the language does, and shows a filter without a field as it is', async () => {
    const { fixture, host } = await render();
    TestBed.inject(TranslocoService).setTranslation({ admin: french }, 'fr', { merge: true });
    await useLanguage('fr');
    fixture.componentInstance.filters.set([
      { key: 'status', name: 'Statut', label: 'Brouillon' },
      { key: 'answers', name: '', label: 'Réponses non attribuées' },
    ]);
    await settle(fixture);
    expect(chips(host)).toEqual(['Statut\u00a0: Brouillon', 'Réponses non attribuées']);
    expect(host.querySelector('bx-chip button')?.getAttribute('aria-label')).toBe(
      'Supprimer Statut\u00a0: Brouillon',
    );
  });

  it('waits for a name and shows no chip for a value without one', async () => {
    const { fixture, host } = await render();
    fixture.componentInstance.filters.set([
      { key: 'tag', name: 'Tag', label: '', loading: true },
      { key: 'gone', name: 'Tag', label: '' },
    ]);
    await settle(fixture);
    expect(chips(host)).toEqual([]);
    expect(host.querySelectorAll('bx-skeleton')).toHaveLength(1);
    expect(clear(host).textContent?.trim()).toBe('Clear filters');
  });
});

describe('the chips of the filters', () => {
  const options = [
    { value: '', label: 'All' },
    { value: 'draft', label: 'Draft' },
  ];

  it('are made from what the field shows, and only while it is set', () => {
    const state = { key: 'state', name: 'Status' };
    expect(searchChip('q', 'Search', 'roof')).toEqual([
      { key: 'q', name: 'Search', label: 'roof' },
    ]);
    expect(searchChip('q', 'Search', '')).toEqual([]);
    expect(choiceChip('state', 'Status', options, 'draft')).toEqual([{ ...state, label: 'Draft' }]);
    expect(choiceChip('state', 'Status', options, 'gone')).toEqual([{ ...state, label: 'gone' }]);
    expect(choiceChip('state', 'Status', options, '')).toEqual([]);
    expect(choiceChip('state', 'Status', options, 'draft', 'draft')).toEqual([]);
  });

  it('write a day in the language of the page', () => {
    expect(dayChip('from', 'Received from', '2026-12-01', 'en')).toEqual([
      { key: 'from', name: 'Received from', label: '1 Dec 2026' },
    ]);
    expect(dayChip('from', 'Eingegangen ab', '2026-12-01', 'de')).toEqual([
      { key: 'from', name: 'Eingegangen ab', label: '01.12.2026' },
    ]);
    for (const day of ['', null, undefined]) expect(dayChip('from', 'From', day, 'en')).toEqual([]);
  });

  // an address can carry it, the server judges it as it is, and the chip is the way to take it back
  it.each([
    ['tomorrow', 'tomorrow'],
    ['2026-02', '2026-02'],
    ['2026-02-31', '2026-02-31'],
    ['2026-13-01', '2026-13-01'],
    ['2026-02-29', '2026-02-29'],
    ['2028-02-29', '29 Feb 2028'],
    ['2028-02-30', '2028-02-30'],
  ])('shows the day %s of an address as %s', (day, label) => {
    expect(dayChip('from', 'From', day, 'en')).toEqual([{ key: 'from', name: 'From', label }]);
  });
});

import { NgTemplateOutlet } from '@angular/common';
import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { find } from '../../../testing/dom';
import { provideCoreTexts } from '../../../testing/texts';

import { ListRows } from './list-rows';
import { SETTLE_MS } from './moved-rows';

@Component({
  imports: [ListRows],
  template: `<bx-list-rows
    [of]="{ isLoading: loading, hasValue: filled, stale }"
    [lines]="4"
  >
    <button type="button">Sort</button>
    <ul>
      @for (entry of entries(); track entry) {
        <li>
          <button type="button" (click)="acted.push(entry)">{{ entry }}</button>
          <ul>
            <li>{{ entry }} has a list of its own</li>
          </ul>
        </li>
      }
    </ul>
    <nav>
      <ul>
        <li>Page 1</li>
        <li><button type="button" (click)="acted.push('page')">Next page</button></li>
      </ul>
    </nav>
  </bx-list-rows>`,
})
class List {
  public readonly loading = signal(true);
  public readonly filled = signal(false);
  public readonly stale = signal(false);
  public readonly entries = signal<readonly string[]>([]);
  public readonly acted: string[] = [];
}

/** Entries in two columns; an entry may have entries of its own, and every row lists its facts. */
@Component({
  imports: [ListRows, NgTemplateOutlet],
  template: `<bx-list-rows [of]="source">
      <ng-container [ngTemplateOutlet]="group" [ngTemplateOutletContext]="{ $implicit: entries() }" />
    </bx-list-rows>
    <ng-template #group let-entries>
      <ul>
        @for (entry of entries; track entry.name) {
          <li data-entry>
            <button type="button" (click)="acted.push(entry.name)">{{ entry.name }}</button>
            <ul>
              <li>a fact</li>
            </ul>
            @if (entry.children?.length) {
              <ng-container
                [ngTemplateOutlet]="group"
                [ngTemplateOutletContext]="{ $implicit: entry.children }"
              />
            }
          </li>
        }
      </ul>
    </ng-template>`,
})
class Groups {
  public readonly source = { isLoading: () => false, hasValue: () => true, stale: () => false };
  public readonly entries = signal<readonly Entry[]>([]);
  public readonly acted: string[] = [];
}
interface Entry {
  readonly name: string;
  readonly children?: readonly Entry[];
}
const named = (...names: string[]): readonly Entry[] => names.map(name => ({ name }));

function renderGroups(entries: readonly Entry[]) {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  const fixture = TestBed.createComponent(Groups);
  const root = fixture.nativeElement as HTMLElement;
  document.body.append(root);
  // every entry of the page is 40 px high, two stand beside each other
  let scrolled = 0;
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const place = [...root.querySelectorAll('li[data-entry]')].indexOf(this);
    return place < 0
      ? new DOMRect(0, 0, 200, 400)
      : new DOMRect((place % 2) * 100 - scrolled, Math.floor(place / 2) * 40, 100, 40);
  });
  const scroll = (by: number): void => {
    scrolled = by;
    find(root, 'ul').dispatchEvent(new Event('scroll'));
  };
  const show = async (next: readonly Entry[]): Promise<void> => {
    fixture.componentInstance.entries.set(next);
    fixture.detectChanges();
    await fixture.whenStable();
    await Promise.resolve();
  };
  const button = (name: string): HTMLButtonElement => {
    const found = [...root.querySelectorAll('button')].find(item => item.textContent === name);
    if (!found) throw new Error(`Missing entry ${name}`);
    return found;
  };
  const click = (name: string): void => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
    Object.defineProperty(event, 'timeStamp', { value: performance.now() });
    button(name).dispatchEvent(event);
  };
  const { acted } = fixture.componentInstance;
  return { acted, show, button, click, scroll, ready: show(entries) };
}

function render(): { fixture: ComponentFixture<List>; list: List; rows: HTMLElement } {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  const fixture = TestBed.createComponent(List);
  document.body.append(fixture.nativeElement as HTMLElement);
  fixture.detectChanges();
  return {
    fixture,
    list: fixture.componentInstance,
    rows: find(fixture.nativeElement as HTMLElement, 'bx-list-rows'),
  };
}

describe('ListRows', () => {
  afterEach(() => jest.restoreAllMocks());

  it('shows the skeleton first, later the rows with a sign while they load again', () => {
    const { fixture, list, rows } = render();
    expect(rows.querySelectorAll('bx-skeleton .shape')).toHaveLength(4);
    expect(rows.querySelector('button')).toBeNull();
    expect(rows.getAttribute('aria-busy')).toBe('true');

    list.loading.set(false);
    list.filled.set(true);
    fixture.detectChanges();
    expect(rows.querySelector('bx-skeleton, .sign')).toBeNull();
    expect(rows.getAttribute('aria-busy')).toBe('false');
    const button = find(rows, 'button');

    list.loading.set(true);
    fixture.detectChanges();
    expect(rows.querySelector('bx-skeleton')).toBeNull();
    expect(rows.querySelector('.sign')).not.toBeNull();
    expect(rows.getAttribute('aria-busy')).toBe('true');
    expect(rows.querySelector('button')).toBe(button);
    expect(rows.hasAttribute('inert')).toBe(false);
  });

  it('takes stale rows out of reach and gives the focus back with the answer', () => {
    const { fixture, list, rows } = render();
    list.filled.set(true);
    fixture.detectChanges();
    const button = find<HTMLButtonElement>(rows, 'button');
    button.focus();

    list.stale.set(true);
    fixture.detectChanges();
    expect(rows.hasAttribute('inert')).toBe(true);
    // what a browser does with the focus inside an inert part
    button.blur();
    expect(document.activeElement).toBe(document.body);

    list.stale.set(false);
    fixture.detectChanges();
    expect(rows.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  it.each([
    ['the entry that had it', ['new', 'Bea', 'Cem'], 'Bea'],
    ['the next one when its entry has gone', ['Ada', 'Cem'], 'Cem'],
    ['the last one when nothing follows', ['Ada'], 'Ada'],
  ])('gives the focus after another query to %s', (_, entries, focused) => {
    const { fixture, list, rows } = render();
    list.filled.set(true);
    list.entries.set(['Ada', 'Bea', 'Cem']);
    fixture.detectChanges();
    const button = find<HTMLButtonElement>(rows, 'li:nth-child(2) button');
    button.focus();
    list.stale.set(true);
    fixture.detectChanges();
    button.blur();

    list.entries.set(entries);
    list.stale.set(false);
    fixture.detectChanges();
    expect(document.activeElement?.textContent).toBe(focused);
  });

  it('keeps the focus in the list when another query finds nothing, and leaves it where the person is', () => {
    const { fixture, list, rows } = render();
    const search = document.body.appendChild(document.createElement('input'));
    for (const typing of [false, true]) {
      list.filled.set(true);
      list.entries.set(['Ada']);
      fixture.detectChanges();
      const button = find<HTMLButtonElement>(rows, 'li button');
      button.focus();
      list.stale.set(true);
      fixture.detectChanges();
      button.blur();
      if (typing) search.focus();
      list.entries.set([]);
      list.stale.set(false);
      fixture.detectChanges();
      expect(document.activeElement).toBe(typing ? search : find(rows, 'button'));
    }
    search.remove();
  });

  it('does nothing on a click that comes before the person can have seen that the row has moved', async () => {
    const { fixture, list, rows } = render();
    // every entry is 40 px high and stands below the one before it, the page numbers below the last one
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const above = this.closest('nav') ? list.entries().length : 0;
      const place = above + Array.from(this.parentElement?.children ?? []).indexOf(this);
      return new DOMRect(0, this.matches('li') ? place * 40 : 0, 100, 40);
    });
    const show = async (...entries: string[]): Promise<void> => {
      list.entries.set(entries);
      fixture.detectChanges();
      await fixture.whenStable();
      await Promise.resolve();
    };
    const click = (entry: string, after: number, detail = 1): void => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail });
      Object.defineProperty(event, 'timeStamp', { value: performance.now() + after });
      Array.from(rows.querySelectorAll('button'))
        .find(button => button.textContent === entry)
        ?.dispatchEvent(event);
    };
    list.filled.set(true);
    await show('Ada', 'Bea', 'Cem');
    // the first rows of the list have not moved
    click('Ada', 0);
    expect(rows.hasAttribute('data-settling')).toBe(false);
    await show('Ada', 'Cem');
    expect(rows.hasAttribute('data-settling')).toBe(true);
    // before the move but answered after it, and just after it
    click('Cem', -50);
    click('Cem', 100);
    // the row above has not moved, and a key is no click of the pointer
    click('Ada', 100);
    click('Cem', 100, 0);
    click('Cem', SETTLE_MS);
    click('Next page', 100);
    expect(list.acted).toEqual(['Ada', 'Ada', 'Cem', 'Cem', 'page']);
    await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
    expect(rows.hasAttribute('data-settling')).toBe(false);
  });

  it('does nothing on a click that comes just after an entry has moved to the side', async () => {
    const { acted, show, click, ready } = renderGroups(named('Ada', 'Bea', 'Cem'));
    await ready;
    await show(named('Bea', 'Cem'));
    click('Bea');
    expect(acted).toEqual([]);
    await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
    click('Bea');
    expect(acted).toEqual(['Bea']);
  });

  it('takes no notice of a part that the person has scrolled to the side', async () => {
    const { acted, show, click, scroll, ready } = renderGroups(named('Ada', 'Bea', 'Cem'));
    await ready;
    scroll(60);
    await show(named('Ada', 'Bea'));
    click('Bea');
    expect(acted).toEqual(['Bea']);
  });

  it('keeps the focus with an entry that changes its place', async () => {
    const { show, button, ready } = renderGroups(named('Ada', 'Bea', 'Cem'));
    await ready;
    for (const name of ['Ada', 'Cem']) {
      button(name).focus();
      await show(named('Cem', 'Bea', 'Ada'));
      expect(document.activeElement).toBe(button(name));
      await show(named('Ada', 'Bea', 'Cem'));
      expect(document.activeElement).toBe(button(name));
    }
  });

  describe('with entries inside an entry', () => {
    const tree = (...children: string[]): readonly Entry[] => [
      { name: 'Studio', children: named(...children) },
      { name: 'News' },
    ];

    it('holds back a click on the entry that has moved, not on the one around it', async () => {
      const { acted, show, click, ready } = renderGroups(tree('Ada', 'Bea', 'Cem'));
      await ready;
      await show(tree('Bea', 'Cem'));
      click('Bea');
      click('News');
      click('Studio');
      expect(acted).toEqual(['Studio']);
    });

    it.each([
      ['the next one beside it', 'Bea', ['Ada', 'Cem'], 'Cem'],
      ['the one before', 'Cem', ['Ada', 'Bea'], 'Bea'],
      ['the entry around it', 'Cem', [], 'Studio'],
    ])('gives the focus of an entry that has gone to %s', async (_, gone, rest, next) => {
      const { show, button, ready } = renderGroups(tree('Ada', 'Bea', 'Cem'));
      await ready;
      button(gone).focus();
      await show(tree(...rest));
      expect(document.activeElement).toBe(button(next));
    });

    it('leaves the focus alone when the person has clicked beside everything', async () => {
      const { show, button, ready } = renderGroups(tree('Ada', 'Bea'));
      await ready;
      button('Ada').focus();
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      button('Ada').blur();
      await new Promise(resolve => setTimeout(resolve));
      await show(tree('Bea'));
      expect(document.activeElement).toBe(document.body);
    });
  });
});

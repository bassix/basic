import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type ProblemDetails } from '@basic/components';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';

import { AdminRecentCard } from './admin-recent-card';
import { type RecentContentEntry } from './kpi-data';

describe('AdminRecentCard content updates', () => {
  let fixture: ComponentFixture<AdminRecentCard>;
  let root: HTMLElement;

  async function content(entries: readonly RecentContentEntry[]): Promise<HTMLElement> {
    fixture.componentRef.setInput('content', entries);
    await settle(fixture);
    const section = find(root, 'section.list');
    expect(find(section, '.list-label').textContent?.trim()).toBe('Content');
    return section;
  }

  function names(section: HTMLElement): string[] {
    return Array.from(
      section.querySelectorAll('.entry .name'),
      name => name.textContent?.trim() ?? '',
    );
  }

  function hrefs(section: HTMLElement): (string | null)[] {
    return Array.from(section.querySelectorAll('.entry'), entry => entry.getAttribute('href'));
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    await TestBed.inject(AdminLanguage).follow('en');
    fixture = TestBed.createComponent(AdminRecentCard);
    root = fixture.nativeElement as HTMLElement;
  });

  it('shows only the skeleton while loading and no filler rows for empty lists', async () => {
    fixture.componentRef.setInput('content', []);
    fixture.componentRef.setInput('loading', true);
    await settle(fixture);
    expect(root.querySelector('bx-skeleton')).not.toBeNull();
    expect(root.querySelector('a')).toBeNull();
    fixture.componentRef.setInput('media', []);
    await settle(fixture);
    expect(root.querySelector('.entry')).toBeNull();
    fixture.componentRef.setInput('loading', false);
    await settle(fixture);
    expect(root.querySelector('bx-skeleton, .entry')).toBeNull();
    expect(root.querySelectorAll('.empty')).toHaveLength(2);
  });

  it('replaces fallback labels and adds or removes dates while retaining entry links', async () => {
    const first: RecentContentEntry = {
      id: 'first',
      kind: 'page',
      title: '',
      publicationState: 'draft',
      changedAt: null,
      commands: ['/content', 'first'],
    };
    const second: RecentContentEntry = {
      id: 'second',
      kind: 'post',
      title: 'Named activity',
      publicationState: 'draft',
      changedAt: '2031-03-04T10:00:00.000Z',
      commands: ['/content', 'second'],
    };
    const section = await content([first, second]);
    expect(names(section)).toEqual(['Untitled', 'Named activity']);
    expect(find(section, '.entry[href="/content/first"]').querySelector('time')).toBeNull();
    expect(find(section, '.entry[href="/content/second"] time').getAttribute('datetime')).toBe(
      second.changedAt,
    );
    expect(hrefs(section)).toEqual(['/content/first', '/content/second']);

    const updated = await content([
      { ...first, title: 'Completed title', changedAt: '2031-03-04T11:00:00.000Z' },
      { ...second, title: '', changedAt: null },
    ]);
    expect(names(updated)).toEqual(['Completed title', 'Untitled']);
    expect(find(updated, '.entry[href="/content/first"] time').getAttribute('datetime')).toBe(
      '2031-03-04T11:00:00.000Z',
    );
    expect(find(updated, '.entry[href="/content/second"]').querySelector('time')).toBeNull();
    expect(updated.textContent).not.toContain('Named activity');
    expect(updated.querySelector(`time[datetime="${second.changedAt}"]`)).toBeNull();
    expect(hrefs(updated)).toEqual(['/content/first', '/content/second']);
  });

  it('prioritizes loading over errors, emits retry once and restores content after recovery', async () => {
    const entry: RecentContentEntry = {
      id: 'retained',
      kind: 'post',
      title: 'Retained activity',
      publicationState: 'draft',
      changedAt: null,
      commands: ['/content', 'retained'],
    };
    const initial = await content([entry]);
    expect(names(initial)).toEqual(['Retained activity']);
    expect(hrefs(initial)).toEqual(['/content/retained']);

    const problem: ProblemDetails = {
      title: 'Activity unavailable',
      detail: 'The activity could not be loaded.',
      status: 503,
    };
    fixture.componentRef.setInput('problem', problem);
    fixture.componentRef.setInput('loading', true);
    await settle(fixture);
    expect(root.querySelectorAll('bx-skeleton')).toHaveLength(1);
    expect(root.querySelector('bx-error-state, .lists, section.list')).toBeNull();

    fixture.componentRef.setInput('loading', false);
    await settle(fixture);
    const error = find(root, 'bx-error-state');
    expect(find(error, '[role="heading"]').textContent?.trim()).toBe(problem.title);
    expect(find(error, '.detail').textContent?.trim()).toBe(problem.detail);
    expect(root.querySelector('bx-skeleton, .lists, section.list')).toBeNull();

    const retry = jest.fn();
    const subscription = fixture.componentInstance.retry.subscribe(retry);
    try {
      const button = find<HTMLButtonElement>(error, 'bx-button button');
      expect(button.textContent?.trim()).toBe('Try again');
      button.click();
      await settle(fixture);
      expect(retry).toHaveBeenCalledTimes(1);

      fixture.componentRef.setInput('problem', null);
      await settle(fixture);
      const restored = find(root, 'section.list');
      expect(names(restored)).toEqual(['Retained activity']);
      expect(hrefs(restored)).toEqual(['/content/retained']);
      expect(root.querySelector('bx-error-state, bx-skeleton')).toBeNull();
    } finally {
      subscription.unsubscribe();
    }
  });

  it('renders only the first five content entries in supplied order without mutating the input', async () => {
    const titles = ['Zulu', 'Amber', 'Maple', 'Birch', 'Willow', 'Cedar'];
    const entries: RecentContentEntry[] = titles.map((title, index) => ({
      id: `entry-${index}`,
      kind: 'post',
      title,
      publicationState: 'draft',
      changedAt: null,
      commands: ['/content', `entry-${index}`],
    }));
    const initial = await content(entries);
    expect(initial.querySelectorAll('a.entry')).toHaveLength(5);
    expect(names(initial)).toEqual(['Zulu', 'Amber', 'Maple', 'Birch', 'Willow']);
    expect(hrefs(initial)).toEqual([
      '/content/entry-0',
      '/content/entry-1',
      '/content/entry-2',
      '/content/entry-3',
      '/content/entry-4',
    ]);
    expect(root.textContent).not.toContain('Cedar');

    const reordered = await content([
      ...entries.slice(5),
      ...entries.slice(1, 5),
      ...entries.slice(0, 1),
    ]);
    expect(reordered.querySelectorAll('a.entry')).toHaveLength(5);
    expect(names(reordered)).toEqual(['Cedar', 'Amber', 'Maple', 'Birch', 'Willow']);
    expect(hrefs(reordered)).toEqual([
      '/content/entry-5',
      '/content/entry-1',
      '/content/entry-2',
      '/content/entry-3',
      '/content/entry-4',
    ]);
    expect(root.textContent).not.toContain('Zulu');
    expect(entries.map(entry => entry.title)).toEqual(titles);
  });

  it('replaces old activity with the empty message and then shows new activity', async () => {
    const original: RecentContentEntry = {
      id: 'original',
      kind: 'page',
      title: 'Original activity',
      publicationState: 'draft',
      changedAt: '2031-03-04T10:00:00.000Z',
      commands: ['/content', 'original'],
    };
    const initial = await content([original]);
    expect(names(initial)).toEqual(['Original activity']);
    expect(find(initial, 'time').getAttribute('datetime')).toBe(original.changedAt);

    const empty = await content([]);
    expect(find(empty, '.empty').textContent?.trim()).toBe('Nothing yet.');
    expect(empty.querySelector('.entry, time')).toBeNull();

    const replacement: RecentContentEntry = {
      id: 'replacement',
      kind: 'post',
      title: 'New activity',
      publicationState: 'published',
      changedAt: '2031-03-04T12:00:00.000Z',
      commands: ['/content', 'replacement'],
    };
    const updated = await content([replacement]);
    expect(names(updated)).toEqual(['New activity']);
    expect(find(updated, 'time').getAttribute('datetime')).toBe(replacement.changedAt);
    expect(updated.querySelector('.empty, .entry[href="/content/original"]')).toBeNull();
    expect(updated.textContent).not.toContain(original.title);
    expect(updated.querySelector(`time[datetime="${original.changedAt}"]`)).toBeNull();
  });
});

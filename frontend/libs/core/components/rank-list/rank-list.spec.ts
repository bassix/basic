import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { type RankItem, RankList } from './rank-list';

const ITEMS: readonly RankItem[] = [
  { name: '/de', count: 1200, note: 'Home page' },
  { name: '/<img src=x onerror=alert(1)>', count: 300 },
  { name: '/de/contact', count: 1 },
];

let fixture: ComponentFixture<RankList>;

async function render(inputs: Record<string, unknown> = {}): Promise<HTMLElement> {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  fixture = TestBed.createComponent(RankList);
  const all = { label: 'Pages', items: ITEMS, nameLabel: 'Page', countLabel: 'Views', ...inputs };

  for (const [name, value] of Object.entries(all)) fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
  await fixture.whenStable();

  return fixture.nativeElement as HTMLElement;
}

const text = (element: Element | null | undefined): string =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const all = (root: HTMLElement, selector: string): string[] =>
  Array.from(root.querySelectorAll(selector)).map(text);

it('shows name, number and a bar relative to the first line', async () => {
  const root = await render();

  expect(all(root, 'li')).toEqual([
    '/de Home page Views 1,200',
    '/<img src=x onerror=alert(1)> Views 300',
    '/de/contact Views 1',
  ]);
  expect(Array.from(root.querySelectorAll('.fill')).map(bar => bar.getAttribute('width'))).toEqual([
    '100%',
    '25%',
    '0.1%',
  ]);
  expect(root.querySelector('ol')?.getAttribute('aria-label')).toBe('Pages');
});

it('never turns a name into markup or a link', async () => {
  const root = await render();

  expect(root.querySelector('img, a')).toBeNull();
});

it('adds the share of the total and splits the list in two columns', async () => {
  const root = await render({ shareLabel: 'Share', shareOf: 1600, columns: 2, wrap: true });

  expect(all(root, '.share')).toEqual([
    'Share',
    'Share',
    'Share 75.0%',
    'Share 18.8%',
    'Share 0.1%',
  ]);
  // one list for a screen reader, whatever the number of columns
  expect(root.querySelectorAll('[role="list"]')).toHaveLength(1);
  expect(root.querySelectorAll('.head')).toHaveLength(2);
  expect(root.style.getPropertyValue('--bx-rank-rows')).toBe('repeat(2, auto)');
  expect(root.querySelector('.name')?.hasAttribute('title')).toBe(false);
});

it('leaves the share out when the total is zero', async () => {
  const root = await render({ shareLabel: 'Share', shareOf: 0 });

  expect(root.querySelector('.share')).toBeNull();
});

it('keeps the room of missing lines and says why there is none', async () => {
  const root = await render({ room: 5 });

  expect(root.querySelectorAll('li')).toHaveLength(5);
  expect(root.querySelectorAll('li[aria-hidden="true"]')).toHaveLength(2);

  fixture.componentRef.setInput('items', []);
  fixture.componentRef.setInput('empty', 'No views');
  fixture.detectChanges();
  expect(all(root, 'li:not([aria-hidden])')).toEqual(['No views']);
  expect(root.querySelectorAll('li[aria-hidden="true"]')).toHaveLength(5);
});

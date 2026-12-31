import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { SUPPORTED_LOCALES } from '@basic/i18n';

import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { inTimeZone } from '../../testing/time-zone';

import { TrendChart, type TrendReference, type TrendView } from './trend-chart';

const DAYS = Array.from({ length: 30 }, (_, index) =>
  new Date(Date.UTC(2026, 10, 24 + index)).toISOString().slice(0, 10),
);
const VIEWS = DAYS.map((_, index) => (index === 15 ? 1165 : index === 5 ? 0 : 60 + index));
const VISITORS = VIEWS.map(value => Math.round(value / 3));

@Component({
  imports: [TrendChart],
  template: `<bx-trend-chart
      label="Visits per day"
      [notes]="['From 3 January']"
      [counted]="counted()"
      [days]="days()"
      [series]="[
        { key: 'views', label: 'Page views', values: views(), shape: 'area' },
        { key: 'visitors', label: 'Visitors', values: visitors(), shape: 'line' },
      ]"
      [reference]="reference()"
      [since]="since()"
      [openEnd]="true"
      [view]="view()"
    /><button type="button">Elsewhere</button>`,
})
class Host {
  public readonly days = signal<readonly string[]>(DAYS);
  public readonly views = signal<readonly number[]>(VIEWS);
  public readonly visitors = signal<readonly number[]>(VISITORS);
  public readonly reference = signal<TrendReference | null>({ label: 'Before: 84', value: 84 });
  public readonly since = signal<string | null>(null);
  public readonly view = signal<TrendView>('chart');
  public readonly counted = signal<readonly boolean[] | null>(null);
}

let fixture: ComponentFixture<Host>;

async function render(): Promise<HTMLElement> {
  // jsdom has no layout: the plot is 1054 by 300 px and starts at the left edge of the window
  jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1054);
  jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  fixture = TestBed.createComponent(Host);
  await update();

  return fixture.nativeElement as HTMLElement;
}

async function update(): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

const text = (root: ParentNode, selector: string): string =>
  (root.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
const texts = (root: ParentNode, selector: string): string[] =>
  Array.from(root.querySelectorAll(selector)).map(element =>
    (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );
const slider = (root: HTMLElement): HTMLElement => find(root, '[role="slider"]');

async function press(root: HTMLElement, key: string): Promise<boolean> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });

  slider(root).dispatchEvent(event);
  await update();

  return event.defaultPrevented;
}

async function pointer(
  target: Element,
  type: string,
  clientX: number,
  pointerType = 'mouse',
): Promise<void> {
  const event = new MouseEvent(type, { clientX, bubbles: true });

  Object.defineProperty(event, 'pointerType', { value: pointerType });
  target.dispatchEvent(event);
  await update();
}

afterEach(() => jest.restoreAllMocks());

describe('TrendChart', () => {
  it('is a named group with a legend that says what every mark means', async () => {
    const root = await render();

    expect(find(root, 'bx-trend-chart').getAttribute('aria-label')).toBe('Visits per day');
    expect(texts(root, '.legend li')).toEqual([
      'Page views',
      'Visitors',
      'Before: 84',
      'Nothing counted',
      'From 3 January',
    ]);
    expect(texts(root, 'text:not(.value)')).toEqual(
      expect.arrayContaining(['0', '1,000', '25 Nov', '16 Dec', 'today']),
    );
    expect(texts(root, 'text.value')).toEqual(['1,165']);
    expect(root.querySelectorAll('circle.empty[cx]')).toHaveLength(2);
  });

  it('is one tab stop: the focus shows the last day, keys walk the days, weeks and edges, Escape closes', async () => {
    const root = await render();
    const day = slider(root);

    expect(day.getAttribute('aria-label')).toBe('Day in the chart');
    expect([day.getAttribute('aria-valuemin'), day.getAttribute('aria-valuemax')]).toEqual([
      '1',
      '30',
    ]);
    expect(root.querySelector('.values')).toBeNull();

    day.dispatchEvent(new FocusEvent('focus'));
    await update();
    expect(text(root, '.values .title')).toBe('Wednesday 23 December, so far');

    expect(await press(root, 'ArrowLeft')).toBe(true);
    expect(day.getAttribute('aria-valuenow')).toBe('29');
    expect(day.getAttribute('aria-valuetext')).toBe(
      'Tuesday 22 December: Page views 88, Visitors 29',
    );

    for (const [key, now] of [
      ['PageDown', '22'],
      ['PageUp', '29'],
      ['Home', '1'],
      ['ArrowLeft', '1'],
      ['ArrowRight', '2'],
      ['End', '30'],
      ['ArrowRight', '30'],
    ] as const) {
      await press(root, key);
      expect([key, day.getAttribute('aria-valuenow')]).toEqual([key, now]);
    }

    expect(await press(root, 'Escape')).toBe(true);
    expect(root.querySelector('.values')).toBeNull();
    expect(await press(root, 'Escape')).toBe(false);
    expect(await press(root, 'Tab')).toBe(false);
  });

  it('shows the nearest day to a mouse and hides it when the mouse leaves', async () => {
    const root = await render();

    await pointer(slider(root), 'pointermove', 560);
    expect(text(root, '.values .title')).toBe('Wednesday 9 December');
    expect(texts(root, '.values dd')).toEqual(['1,165', '388']);
    expect(find(root, '.layer').classList.contains('mirrored')).toBe(false);
    expect(root.querySelector('text.value')).toBeNull();

    await pointer(slider(root), 'pointermove', 1040);
    expect(find(root, '.layer').classList.contains('mirrored')).toBe(true);

    await pointer(slider(root), 'pointerleave', 1040);
    expect(root.querySelector('.values')).toBeNull();
    expect(texts(root, 'text.value')).toEqual(['1,165']);
  });

  it('closes the values under the mouse with Escape although the focus is elsewhere', async () => {
    const root = await render();

    await pointer(slider(root), 'pointermove', 560);
    find(root, 'button').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await update();
    expect(root.querySelector('.values')).toBeNull();
  });

  it('tells the two series apart without colour: dashes and rings against a line and points', async () => {
    const root = await render();
    const [first, second] = ['1', '2'].map(tone => find(root, `g[data-tone="${tone}"]`));

    expect(first?.querySelector('.stroke')?.getAttribute('stroke-dasharray')).toBeNull();
    expect(second?.querySelector('.stroke')?.getAttribute('stroke-dasharray')).toBe('6 4');
    expect(
      [first, second].map(line => line?.querySelector('circle')?.getAttribute('class')),
    ).toEqual(['dot', 'ring']);
    expect(
      Array.from(root.querySelectorAll('.legend [data-tone] circle')).map(mark =>
        mark.getAttribute('class'),
      ),
    ).toEqual(['dot', 'ring']);

    await pointer(slider(root), 'pointermove', 560);
    expect(
      Array.from(root.querySelectorAll('.drawing > circle[data-tone]')).map(mark =>
        mark.getAttribute('class'),
      ),
    ).toEqual(['dot', 'ring']);
  });

  it('does not call a day empty on which something else was counted', async () => {
    const root = await render();

    fixture.componentInstance.counted.set(DAYS.map(() => true));
    await update();
    expect(root.querySelector('circle.empty')).toBeNull();

    await pointer(slider(root), 'pointerdown', 230, 'touch');
    expect(texts(root, '.values dd')).toEqual(['0', '0']);
  });

  it('draws no day as zero when counting begins after the last one', async () => {
    const root = await render();

    fixture.componentInstance.since.set('2027-01-01');
    await update();
    expect(root.querySelector('g[data-tone] circle, circle.empty, text.value')).toBeNull();
    expect(slider(root).getAttribute('aria-valuetext')).toContain('Not counted yet');
  });

  it.each(['Pacific/Auckland', 'America/Los_Angeles'])(
    'keeps the calendar day in %s',
    async zone => {
      inTimeZone(zone);
      const root = await render();

      await press(root, 'End');
      expect(text(root, '.values .title')).toBe('Wednesday 23 December, so far');
      expect(texts(root, 'text')).toContain('25 Nov');
    },
  );

  it('leaves the number of the marked day to the value box and keeps the numbers of the other days', async () => {
    const root = await render();

    fixture.componentInstance.days.set(DAYS.slice(0, 7));
    fixture.componentInstance.views.set([94, 87, 51, 65, 103, 113, 46]);
    await update();
    expect(texts(root, 'text.value')).toEqual(['94', '87', '51', '65', '103', '113', '46']);

    await pointer(slider(root), 'pointermove', 544);
    expect(texts(root, '.values dd')[0]).toBe('65');
    expect(texts(root, 'text.value')).toEqual(['94', '87', '51', '103', '113', '46']);
  });

  it('keeps the box after a touch until the next touch elsewhere', async () => {
    const root = await render();

    await pointer(slider(root), 'pointerdown', 230, 'touch');
    await pointer(slider(root), 'pointerleave', 230, 'touch');
    expect(text(root, '.values')).toContain('Nothing counted');

    await pointer(find(root, '.legend'), 'pointerdown', 10, 'touch');
    expect(root.querySelector('.values')).toBeNull();
  });

  it('says in the free part since when it counts and does not call the days before it zero', async () => {
    const root = await render();

    fixture.componentInstance.since.set('2026-12-15');
    await update();
    expect(text(root, '.since')).toBe('Counted since 15 December');
    // a narrower chart bounds the note before it has measured again
    expect(root.querySelector('bx-trend-chart')?.getAttribute('style')).toMatch(
      /--bx-trend-since-width: min\([\d.]+px, 100% - [\d.]+px\)/,
    );

    await press(root, 'Home');
    expect(slider(root).getAttribute('aria-valuetext')).toBe(
      'Tuesday 24 November: Not counted yet',
    );
    // no point on the days of a long range, only today's
    expect(root.querySelectorAll('circle.dot[r="4"]')).toHaveLength(1);
  });

  it('shows the same days as a table in the same box, the newest first and none before the first counted day', async () => {
    const root = await render();
    const box = find(root, '.box');

    await press(root, 'Home');
    fixture.componentInstance.view.set('table');
    fixture.componentInstance.since.set('2026-12-15');
    await update();

    expect(find(root, '.box')).toBe(box);
    expect(root.querySelector('[role="slider"]')).toBeNull();
    expect(text(root, 'caption')).toBe('Visits per day');
    expect(texts(root, 'thead th')).toEqual(['Day', 'Page views', 'Visitors']);
    expect(texts(root, 'tbody tr')).toHaveLength(9);
    expect(text(root, 'tfoot')).toBe('Counted since 15 December');
    expect(texts(root, 'tbody tr:first-child :is(th, td)')).toEqual([
      'Wed 23 December, so far',
      '89',
      '30',
    ]);

    fixture.componentInstance.view.set('chart');
    await update();
    expect(root.querySelector('.values')).toBeNull();
  });

  it.each(SUPPORTED_LOCALES)('speaks %s in every part', async locale => {
    const root = await render();

    fixture.componentInstance.since.set('2026-12-15');
    fixture.componentInstance.days.set(DAYS.slice(-7));
    await useLanguage(locale);
    await press(root, 'End');
    const spoken = [
      slider(root).getAttribute('aria-label'),
      slider(root).getAttribute('aria-valuetext'),
      root.textContent,
    ].join(' ');

    expect(spoken).not.toMatch(/trend\./);
    expect(spoken).not.toContain('{{');
  });
});

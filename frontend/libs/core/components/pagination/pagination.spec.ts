import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { Select } from '../select/select';

import { Pagination, pageItems } from './pagination';

@Component({
  imports: [Pagination],
  template: '<bx-pagination label="Pagination" [page]="2" [pages]="5" />',
})
class Routed {}

async function render(
  page: number,
  pages: number,
  inputs: Record<string, unknown> = {},
): Promise<{ fixture: ComponentFixture<Pagination>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: '**', children: [] }]), provideCoreTexts()],
  });
  const fixture = TestBed.createComponent(Pagination);

  fixture.componentRef.setInput('label', 'Pagination');
  fixture.componentRef.setInput('page', page);
  fixture.componentRef.setInput('pages', pages);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  await fixture.whenStable();
  fixture.detectChanges();

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

/** Assert native handling after RouterLink, then stop JSDOM from attempting browser navigation. */
function modifiedClick(link: HTMLElement, init: MouseEventInit): void {
  link.addEventListener(
    'click',
    event => {
      expect(event.defaultPrevented).toBe(false);
      event.preventDefault();
    },
    { once: true },
  );
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
}

const texts = (root: HTMLElement): string[] =>
  Array.from(root.querySelectorAll('li')).map(item => item.textContent.replace(/\s+/g, ' ').trim());

describe('pageItems', () => {
  it('shows all pages of a short list', () => {
    expect(pageItems(2, 4)).toEqual([1, 2, 3, 4]);
  });

  it('shows the first and last page, the current one with its neighbours, and a gap for the rest', () => {
    expect(pageItems(1, 12)).toEqual([1, 2, null, 12]);
    expect(pageItems(6, 12)).toEqual([1, null, 5, 6, 7, null, 12]);
    expect(pageItems(12, 12)).toEqual([1, null, 11, 12]);
  });

  it('shows no gap when only one page is missing between the shown pages', () => {
    expect(pageItems(3, 12)).toEqual([1, 2, 3, 4, null, 12]);
  });

  it('handles one page', () => {
    expect(pageItems(1, 1)).toEqual([1]);
  });

  it.each([
    [1, 0, []],
    [1, 2, [1, 2]],
    [2, 2, [1, 2]],
    [4, 12, [1, null, 3, 4, 5, null, 12]],
    [9, 12, [1, null, 8, 9, 10, null, 12]],
  ] as const)('returns the items for current page %i of %i pages', (current, total, expected) => {
    expect(pageItems(current, total)).toEqual(expected);
  });
});

describe('Pagination', () => {
  it('keeps routed destinations and current-page semantics in the pill variant', async () => {
    const { root } = await render(2, 5, { variant: 'pill' });
    expect(root.getAttribute('data-variant')).toBe('pill');
    expect(find(root, '.step').textContent).toContain('Back');
    expect(find(root, '.step').getAttribute('href')).toBe('/?page=1');
    expect(find(root, '[aria-current="page"]').textContent?.trim()).toBe('2');
  });
  it('opts navigators into stacked compact local footers while retaining measured defaults', async () => {
    const { fixture, root } = await render(1, 6, {
      mode: 'local',
      size: 20,
      total: 101,
      layout: 'stacked',
      sizeChoices: [20, 24, 48, 96],
    });
    expect(find(root, '.footer').classList.contains('stacked')).toBe(true);
    expect(find(root, '.footer').classList.contains('compact')).toBe(true);
    expect(find(root, '.page-status').getAttribute('aria-current')).toBe('page');
    expect(Array.from(root.querySelectorAll('option'), option => option.value)).toEqual([
      '20',
      '24',
      '48',
      '96',
    ]);
    const changed = jest.fn();
    fixture.componentInstance.paginationChange.subscribe(changed);
    find<HTMLButtonElement>(root, 'li:last-child button').click();
    expect(changed).toHaveBeenCalledWith({ page: 2, size: 20 });
    expect(root.querySelector('a')).toBeNull();
    fixture.componentRef.setInput('layout', 'measured');
    await fixture.whenStable();
    expect(root.querySelector('.stacked, .compact')).toBeNull();
  });

  it('keeps the named navigation landmark directly inside the host for page-only layouts', async () => {
    const { root } = await render(6, 12);

    expect(find(root, 'nav').getAttribute('aria-label')).toBe('Pagination');
    expect(find(root, 'nav').parentElement).toBe(root);
    expect(root.querySelector('.footer')).toBeNull();
  });

  it('marks the current page with aria-current and names each page link "Page n"', async () => {
    const { root } = await render(6, 12);
    const numbers = Array.from(root.querySelectorAll('a.number'));

    expect(numbers.map(link => link.getAttribute('aria-label'))).toEqual([
      'Page 1',
      'Page 5',
      'Page 6',
      'Page 7',
      'Page 12',
    ]);
    expect(numbers.map(link => link.getAttribute('aria-current'))).toEqual([
      null,
      null,
      'page',
      null,
      null,
    ]);
    expect(texts(root)).toEqual(['Previous', '1', '…', '5', '6', '7', '…', '12', 'Next']);
  });

  it('links previous, next and the pages to the page parameter of the route', async () => {
    const { root } = await render(6, 12);
    const hrefs = Array.from(root.querySelectorAll('a[href]')).map(link =>
      link.getAttribute('href'),
    );

    expect(hrefs).toEqual([
      '/?page=5',
      '/?page=1',
      '/?page=5',
      '/?page=6',
      '/?page=7',
      '/?page=12',
      '/?page=7',
    ]);
  });

  it('shows Previous as an unavailable link on the first page: no target, not focusable, announced as disabled', async () => {
    const { root } = await render(1, 12);
    const previous = find(root, 'li:first-child a');

    expect(previous.getAttribute('aria-disabled')).toBe('true');
    expect(previous.getAttribute('role')).toBe('link');
    expect(previous.hasAttribute('href')).toBe(false);

    document.body.append(root);
    previous.focus();

    expect(document.activeElement).not.toBe(previous);
    root.remove();
    expect(find(root, 'li:last-child a').hasAttribute('href')).toBe(true);
  });

  it('shows Next as an unavailable link on the last page', async () => {
    const { root } = await render(12, 12);
    const next = find(root, 'li:last-child a');

    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(next.hasAttribute('href')).toBe(false);
    expect(find(root, 'li:first-child a').hasAttribute('href')).toBe(true);
  });

  it('hides the gap from screen readers', async () => {
    const { root } = await render(6, 12);
    const gaps = Array.from(root.querySelectorAll('.gap'));

    expect(gaps).toHaveLength(2);
    expect(gaps.every(gap => gap.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('follows a click: the page changes and the address carries the page', async () => {
    const { fixture, root } = await render(6, 12);
    const router = TestBed.inject(Router);

    find<HTMLAnchorElement>(root, 'a[aria-label="Page 7"]').click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.componentInstance.page()).toBe(7);
    expect(find(root, '[aria-current="page"]').textContent.trim()).toBe('7');
    expect(router.url).toBe('/?page=7');

    find<HTMLAnchorElement>(root, 'li:last-child a').click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.componentInstance.page()).toBe(8);
  });

  it('keeps the route, the other query parameters and the fragment', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'list', component: Routed }]), provideCoreTexts()],
    });
    const harness = await RouterTestingHarness.create('/list?sort=name#results');
    const router = TestBed.inject(Router);

    await harness.fixture.whenStable();
    harness.detectChanges();
    find<HTMLAnchorElement>(
      harness.fixture.nativeElement as HTMLElement,
      'a[aria-label="Page 3"]',
    ).click();
    await harness.fixture.whenStable();

    expect(router.url).toBe('/list?sort=name&page=3#results');
  });

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
    ['Shift', { shiftKey: true }],
    ['Alt', { altKey: true }],
    ['the middle button', { button: 1 }],
  ])(
    'does not change the page when a link is clicked with %s (the browser opens a tab)',
    async (_name, init) => {
      const { fixture, root } = await render(6, 12);
      const changes: number[] = [];

      fixture.componentInstance.page.subscribe(page => changes.push(page));

      for (const selector of ['li:first-child a', 'a[aria-label="Page 7"]', 'li:last-child a']) {
        modifiedClick(find<HTMLAnchorElement>(root, selector), init);
      }

      await fixture.whenStable();
      fixture.detectChanges();

      expect(changes).toEqual([]);
      expect(fixture.componentInstance.page()).toBe(6);
    },
  );

  it('changes the page, and reports it, for a plain click on each kind of link', async () => {
    const { fixture, root } = await render(6, 12);
    const changes: number[] = [];

    fixture.componentInstance.page.subscribe(page => changes.push(page));

    find<HTMLAnchorElement>(root, 'a[aria-label="Page 7"]').click();
    await fixture.whenStable();
    fixture.detectChanges();
    find<HTMLAnchorElement>(root, 'li:first-child a').click();
    await fixture.whenStable();
    fixture.detectChanges();
    find<HTMLAnchorElement>(root, 'li:last-child a').click();
    await fixture.whenStable();

    expect(changes).toEqual([7, 6, 7]);
  });
});

describe('sized Pagination', () => {
  it('filters size choices and requests only a different choice from the current input', async () => {
    const choices = Object.freeze([
      20,
      0,
      -1,
      24.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      48,
    ]);
    const replacement = Object.freeze([20, 96]);
    const { fixture, root } = await render(3, 11, {
      mode: 'local',
      size: 20,
      total: 201,
      sizeChoices: choices,
    });
    const router = TestBed.inject(Router);
    const select = find<HTMLSelectElement>(root, 'select');
    const child = fixture.debugElement.query(By.directive(Select));
    const changes = jest.fn();
    const pages = jest.fn();
    fixture.componentInstance.paginationChange.subscribe(changes);
    fixture.componentInstance.page.subscribe(pages);

    expect(Array.from(select.options, option => option.value).filter(Boolean)).toEqual([
      '20',
      '48',
    ]);
    for (const value of ['20', '24', '020', '48.0', ''])
      child.triggerEventHandler('valueChange', value);
    expect(changes).not.toHaveBeenCalled();
    expect(pages).not.toHaveBeenCalled();

    fixture.componentRef.setInput('sizeChoices', replacement);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(Array.from(select.options, option => option.value).filter(Boolean)).toEqual([
      '20',
      '96',
    ]);
    child.triggerEventHandler('valueChange', '48');
    expect(changes).not.toHaveBeenCalled();
    expect(pages).not.toHaveBeenCalled();
    child.triggerEventHandler('valueChange', '96');
    expect(changes.mock.calls).toEqual([[{ page: 1, size: 96 }]]);
    expect(pages).not.toHaveBeenCalled();
    expect(fixture.componentInstance.page()).toBe(3);
    expect(fixture.componentInstance.size()).toBe(20);
    expect(router.url).toBe('/');

    fixture.componentRef.setInput('page', 1);
    fixture.componentRef.setInput('size', 96);
    fixture.componentRef.setInput('pages', 3);
    await fixture.whenStable();
    fixture.detectChanges();
    child.triggerEventHandler('valueChange', '96');
    expect(changes.mock.calls).toEqual([[{ page: 1, size: 96 }]]);
    expect(pages).not.toHaveBeenCalled();
    expect(router.url).toBe('/');
    expect(choices).toEqual([
      20,
      0,
      -1,
      24.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      48,
    ]);
    expect(replacement).toEqual([20, 96]);
  });

  it.each(['loading', 'error'])(
    'ignores a child size request during %s and accepts it after recovery',
    async state => {
      const { fixture, root } = await render(3, 11, {
        mode: 'local',
        size: 20,
        total: 201,
        sizeChoices: [20, 96],
      });
      const router = TestBed.inject(Router);
      const child = fixture.debugElement.query(By.directive(Select));
      const changes = jest.fn();
      const pages = jest.fn();
      fixture.componentInstance.paginationChange.subscribe(changes);
      fixture.componentInstance.page.subscribe(pages);
      fixture.componentRef.setInput('state', state);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(find<HTMLSelectElement>(root, 'select').disabled).toBe(true);
      child.triggerEventHandler('valueChange', '96');
      expect(changes).not.toHaveBeenCalled();
      expect(pages).not.toHaveBeenCalled();
      expect(fixture.componentInstance.page()).toBe(3);
      expect(fixture.componentInstance.size()).toBe(20);
      expect(router.url).toBe('/');

      fixture.componentRef.setInput('state', 'success');
      await fixture.whenStable();
      fixture.detectChanges();
      child.triggerEventHandler('valueChange', '96');
      expect(changes.mock.calls).toEqual([[{ page: 1, size: 96 }]]);
      expect(pages).not.toHaveBeenCalled();
      expect(fixture.componentInstance.page()).toBe(3);
      expect(fixture.componentInstance.size()).toBe(20);
      expect(router.url).toBe('/');
    },
  );

  it('hides the size control while retaining measured range and fixed-size local transitions', async () => {
    const { fixture, root } = await render(1, 5, {
      mode: 'local',
      size: 25,
      total: 101,
      showSizeControl: false,
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/?page=7&filter=kept#outer');
    const changes = jest.fn();
    fixture.componentInstance.paginationChange.subscribe(changes);
    let width = 800;
    Object.defineProperty(root, 'clientWidth', { get: () => width });
    Object.defineProperty(find(root, '.range'), 'offsetWidth', { value: 100 });
    const controls = Array.from(root.querySelectorAll('li:not(.compact-status)'));
    for (const control of controls) Object.defineProperty(control, 'offsetWidth', { value: 60 });
    expect(root.querySelector('.page-size, select')).toBeNull();
    expect(find(root, '.range').textContent.trim()).toBe('1–25 of 101');
    for (const paneWidth of [800, 400]) {
      width = paneWidth;
      fixture.componentRef.setInput('label', `Fixed list ${paneWidth}`);
      await fixture.whenStable();
      expect(root.querySelector('.stacked') !== null).toBe(paneWidth === 400);
      expect(root.querySelector('.compact')).toBeNull();
    }
    find<HTMLButtonElement>(root, 'li:last-child button').click();
    expect(changes.mock.calls).toEqual([[{ page: 2, size: 25 }]]);
    fixture.componentRef.setInput('page', 2);
    await fixture.whenStable();
    expect(find(root, '.range').textContent.trim()).toBe('26–50 of 101');
    expect(router.url).toBe('/?page=7&filter=kept#outer');
    expect(fixture.componentInstance.size()).toBe(25);
  });

  it('keeps the size label inline with, and associated with, the native select', async () => {
    const { root } = await render(1, 11, { size: 20, total: 201 });
    const select = find<HTMLSelectElement>(root, 'select');
    const label = find<HTMLLabelElement>(root, '.page-size');
    expect(select.labels?.[0]).toBe(label);
    expect(label.textContent).toContain('Items per page');
    expect(Array.from(find(root, '.footer').children).map(child => child.className)).toEqual([
      'page-size',
      'range',
      '',
    ]);
  });

  it.each([
    [0, 1, 20, '0–0 of 0'],
    [1, 1, 20, '1–1 of 1'],
    [20, 1, 20, '1–20 of 20'],
    [21, 2, 20, '21–21 of 21'],
    [101, 6, 20, '101–101 of 101'],
    [201, 11, 20, '201–201 of 201'],
    [1201, 13, 100, '1,201–1,201 of 1,201'],
  ])('shows the completed range for %i items on page %i', async (total, page, size, range) => {
    const { root } = await render(page, Math.ceil(total / size), { size, total });
    expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(find(root, '[role="status"]').textContent.trim()).toBe(range);
    expect(root.querySelector('nav') !== null).toBe(total > size);
    expect(find<HTMLSelectElement>(root, 'select').value).toBe(String(size));
  });

  it('emits one allowlisted size transition to page 1 without a page emission or navigation', async () => {
    const { fixture, root } = await render(6, 12, { size: 20, total: 201 });
    const changes = jest.fn();
    const pages = jest.fn();
    fixture.componentInstance.paginationChange.subscribe(changes);
    fixture.componentInstance.page.subscribe(pages);
    const select = find<HTMLSelectElement>(root, 'select');
    document.body.append(root);
    select.focus();
    select.value = '50';
    select.dispatchEvent(new Event('change'));
    fixture.componentRef.setInput('size', 50);
    fixture.componentRef.setInput('page', 1);
    await fixture.whenStable();
    expect(changes.mock.calls).toEqual([[{ page: 1, size: 50 }]]);
    expect(pages).not.toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/');
    expect(document.activeElement).toBe(select);
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(changes).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it('uses native local buttons and keeps independent instances and the outer URL unchanged', async () => {
    const { fixture, root } = await render(2, 11, { mode: 'local', size: 20, total: 201 });
    const other = TestBed.createComponent(Pagination);
    for (const [key, value] of Object.entries({
      label: 'Other list',
      page: 3,
      pages: 11,
      mode: 'local',
      size: 20,
      total: 201,
    }))
      other.componentRef.setInput(key, value);
    await other.whenStable();
    const changes = jest.fn();
    fixture.componentInstance.paginationChange.subscribe(changes);
    expect(root.querySelectorAll('a')).toHaveLength(0);
    find<HTMLButtonElement>(root, 'li:last-child button').click();
    await fixture.whenStable();
    expect(changes.mock.calls).toEqual([[{ page: 3, size: 20 }]]);
    expect(other.componentInstance.page()).toBe(3);
    expect(other.componentInstance.size()).toBe(20);
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it.each(['loading', 'error'])(
    'suppresses stale ranges and movement during %s, then announces the completed range once',
    async state => {
      const { fixture, root } = await render(2, 11, { size: 20, total: 201, state });
      const changes = jest.fn();
      fixture.componentInstance.paginationChange.subscribe(changes);
      expect(root.querySelector('.range, .page-status, .fallback, nav')).toBeNull();
      expect(find(root, '.footer').children).toHaveLength(1);
      expect(find<HTMLSelectElement>(root, 'select').disabled).toBe(true);
      expect(root.querySelectorAll('a[href]')).toHaveLength(0);
      find(root, 'select').dispatchEvent(new Event('change'));
      expect(changes).not.toHaveBeenCalled();
      fixture.componentRef.setInput('state', 'success');
      await fixture.whenStable();
      fixture.detectChanges();
      expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
      expect(find(root, '[role="status"]').textContent.trim()).toBe('21–40 of 201');
      expect(find(root, '[role="status"]').getAttribute('aria-live')).toBe('polite');
      fixture.componentRef.setInput('state', state);
      await fixture.whenStable();
      expect(root.querySelector('.range, .page-status, .fallback, nav')).toBeNull();
      expect(find(root, '.footer').children).toHaveLength(1);
    },
  );

  it('formats ranges in the active locale without fabricating an initial total', async () => {
    const { fixture, root } = await render(1, 0, { size: 20, state: 'loading' });
    expect(root.querySelector('[role="status"], .fallback')).toBeNull();
    await useLanguage('de');
    fixture.componentRef.setInput('state', 'success');
    fixture.componentRef.setInput('total', 1201);
    await fixture.whenStable();
    expect(find(root, '[role="status"]').textContent.trim()).toBe('1–20 von 1.201');
  });

  it('retains native routed links including size, merged parameters and fragment, without a second event', async () => {
    const { fixture, root } = await render(2, 11, {
      size: 24,
      sizeParam: 'limit',
      pageParam: 'assetsPage',
      total: 201,
    });
    await TestBed.inject(Router).navigateByUrl('/?filter=image#results');
    await fixture.whenStable();
    fixture.detectChanges();
    const changes = jest.fn();
    fixture.componentInstance.paginationChange.subscribe(changes);
    const next = find<HTMLAnchorElement>(root, 'li:last-child a');
    expect(next.getAttribute('href')).toBe('/?filter=image&assetsPage=3&limit=24#results');
    for (const init of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      modifiedClick(next, init);
    }
    expect(TestBed.inject(Router).url).toBe('/?filter=image#results');
    expect(changes).not.toHaveBeenCalled();
    next.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe(next.getAttribute('href'));
    expect(changes).not.toHaveBeenCalled();
  });

  it('keeps the initiating control or falls back to the current page, without stealing background focus', async () => {
    const { fixture, root } = await render(2, 3, { mode: 'local', size: 20, total: 41 });
    document.body.append(root);
    const next = find<HTMLButtonElement>(root, 'li:last-child button');
    next.focus();
    next.click();
    fixture.componentRef.setInput('page', 3);
    await fixture.whenStable();
    expect(document.activeElement).toBe(find(root, '[aria-current="page"]'));
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    fixture.componentRef.setInput('page', 1);
    await fixture.whenStable();
    expect(document.activeElement).toBe(outside);
    root.remove();
    outside.remove();
  });

  it.each([
    ['next', false],
    ['next', true],
    ['size', false],
    ['size', true],
  ] as const)(
    'recovers %s focus across loading unless focus moved elsewhere (%s)',
    async (action, movedOutside) => {
      const { fixture, root } = await render(2, 3, { mode: 'local', size: 20, total: 41 });
      const outside = document.createElement('button');
      document.body.append(root, outside);
      try {
        const select = find<HTMLSelectElement>(root, 'select');
        const control = action === 'next' ? find(root, 'li:last-child button') : select;
        control.focus();
        const changes = jest.fn();
        fixture.componentInstance.paginationChange.subscribe(changes);
        if (action === 'next') control.click();
        else {
          select.value = '50';
          select.dispatchEvent(new Event('change'));
        }
        expect(changes.mock.calls).toEqual([
          [action === 'next' ? { page: 3, size: 20 } : { page: 1, size: 50 }],
        ]);
        fixture.componentRef.setInput('state', 'loading');
        await fixture.whenStable();
        expect(root.querySelector('nav')).toBeNull();
        expect(select.disabled).toBe(true);
        // Simulate the browser dropping focus: JSDOM cannot blur a disabled select.
        if (action === 'size') select.disabled = false;
        control.blur();
        if (action === 'size') select.disabled = true;
        if (movedOutside) {
          outside.focus();
          outside.blur();
        }
        expect(document.activeElement).toBe(document.body);
        fixture.componentRef.setInput('page', action === 'next' ? 3 : 1);
        if (action === 'size') {
          fixture.componentRef.setInput('size', 50);
          fixture.componentRef.setInput('pages', 1);
        }
        fixture.componentRef.setInput('state', 'success');
        await fixture.whenStable();
        expect(document.activeElement).toBe(
          movedOutside
            ? document.body
            : action === 'next'
              ? find(root, '[aria-current="page"]')
              : select,
        );
      } finally {
        root.remove();
        outside.remove();
      }
    },
  );
  it('fits the column and wider panes on one row, stacking at 360 px based on its own measured width', async () => {
    const { fixture, root } = await render(1, 11, { mode: 'local', size: 20, total: 201 });
    let width = 646;
    Object.defineProperty(root, 'clientWidth', { get: () => width });
    Object.defineProperty(find(root, '.page-size'), 'offsetWidth', { value: 180 });
    Object.defineProperty(find(root, '.range'), 'offsetWidth', { value: 88 });
    find(root, '.footer').style.columnGap = '8px';
    find(root, 'ul').style.columnGap = '4px';
    for (const item of root.querySelectorAll('li')) {
      const controlWidth = item.matches(':first-child')
        ? 100
        : item.matches(':last-child')
          ? 80
          : 40;
      Object.defineProperty(item, 'offsetWidth', { value: controlWidth });
    }
    // Six numbered-navigation controls plus five gaps take 360 px; context and two gaps total 644 px.
    for (const paneWidth of [646, 360, 1040, 643, 644, 646]) {
      width = paneWidth;
      fixture.componentRef.setInput('label', `Pane ${paneWidth}`);
      await fixture.whenStable();
      expect(root.querySelector('.stacked') !== null).toBe(paneWidth < 644);
      expect(root.querySelector('.compact')).toBeNull();
    }
  });

  it('uses compact navigation only when the numbered controls exceed the pane width and restores focus', async () => {
    const { fixture, root } = await render(2, 11, { mode: 'local', size: 20, total: 201 });
    let width = 384;
    Object.defineProperty(root, 'clientWidth', { get: () => width });
    for (const item of root.querySelectorAll('li'))
      Object.defineProperty(item, 'offsetWidth', { value: 100 });
    document.body.append(root);
    const control = find<HTMLButtonElement>(root, 'button[aria-label="Page 3"]');
    control.focus();
    control.click();
    fixture.componentRef.setInput('label', 'Narrow pane');
    await fixture.whenStable();
    expect(root.querySelector('.compact')).not.toBeNull();
    expect(document.activeElement).toBe(find(root, '.page-status'));
    width = 1024;
    fixture.componentRef.setInput('label', 'Wide pane');
    await fixture.whenStable();
    expect(root.querySelector('.compact')).toBeNull();
    expect(document.activeElement).toBe(find(root, '[aria-current="page"]'));
    // Enlarged or longer translated controls can overflow even a wide pane.
    width = 500;
    fixture.componentRef.setInput('label', 'Enlarged controls');
    await fixture.whenStable();
    expect(root.querySelector('.compact')).not.toBeNull();
    root.remove();
  });
});

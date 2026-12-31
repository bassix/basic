import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { find } from '../../testing/dom';

import { type BreadcrumbItem, Breadcrumbs } from './breadcrumbs';

const TRAIL: readonly BreadcrumbItem[] = [
  { label: 'Home', href: '/en' },
  { label: 'Services', href: '/en/services' },
  { label: 'Consulting' },
];

function render(items: readonly BreadcrumbItem[] = TRAIL, parentsOnly = false): HTMLElement {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(Breadcrumbs);

  fixture.componentRef.setInput('label', 'Breadcrumb');
  fixture.componentRef.setInput('items', items);
  fixture.componentRef.setInput('parentsOnly', parentsOnly);
  fixture.detectChanges();

  return fixture.nativeElement as HTMLElement;
}

describe('Breadcrumbs', () => {
  it('is a navigation landmark with a name and an ordered list of the steps', () => {
    const root = render();
    const nav = find(root, 'nav');

    expect(nav.getAttribute('aria-label')).toBe('Breadcrumb');
    expect(find(nav, 'ol').tagName).toBe('OL');
    expect(Array.from(nav.querySelectorAll('li')).map(item => item.textContent.trim())).toEqual([
      'Home',
      'Services',
      'Consulting',
    ]);
  });

  it('marks the compact trail on its host and still renders every step (CSS decides what a phone shows)', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(Breadcrumbs);
    const host = fixture.nativeElement as HTMLElement;

    fixture.componentRef.setInput('label', 'Breadcrumb');
    fixture.componentRef.setInput('items', TRAIL);
    fixture.componentRef.setInput('compact', true);
    fixture.detectChanges();

    expect(host.classList.contains('compact')).toBe(true);
    expect(host.querySelectorAll('li')).toHaveLength(3);
  });

  it('sets no tone attribute by default and marks the muted trail alone or with the dark band and compact density', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(Breadcrumbs);
    const host = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('label', 'Breadcrumb');
    fixture.componentRef.setInput('items', TRAIL);
    fixture.detectChanges();
    expect(host.hasAttribute('data-link-tone')).toBe(false);

    fixture.componentRef.setInput('linkTone', 'muted');
    fixture.detectChanges();
    expect(host.getAttribute('data-link-tone')).toBe('muted');

    fixture.componentRef.setInput('tone', 'dark');
    fixture.componentRef.setInput('density', 'compact');
    fixture.detectChanges();
    expect(host.getAttribute('data-link-tone')).toBe('muted');
    expect(host.getAttribute('data-tone')).toBe('dark');
    expect(host.getAttribute('data-density')).toBe('compact');
    expect(Array.from(host.querySelectorAll('a')).map(a => a.getAttribute('href'))).toEqual([
      '/en',
      '/en/services',
    ]);
    expect(host.querySelector('[aria-current="page"]')?.textContent.trim()).toBe('Consulting');
  });

  it('marks the last step, and only the last step, as the current page', () => {
    const root = render();
    const current = Array.from(root.querySelectorAll('[aria-current]'));

    expect(current).toHaveLength(1);
    expect(current[0]?.getAttribute('aria-current')).toBe('page');
    expect(current[0]?.textContent.trim()).toBe('Consulting');
    expect(root.querySelector('li:last-child a')).toBeNull();
  });

  it('never marks the last parent as the current page in a parents-only trail', () => {
    const root = render(TRAIL, true);
    expect(find(root, 'li:last-child span').textContent).toBe('Consulting');
    expect(root.querySelector('[aria-current]')).toBeNull();
  });

  it('links the steps before the current page', () => {
    const links = Array.from(render().querySelectorAll('a'));

    expect(links.map(link => link.getAttribute('href'))).toEqual(['/en', '/en/services']);
  });

  it('hides the separators from screen readers', () => {
    const icons = Array.from(render().querySelectorAll('bx-icon svg'));

    expect(icons).toHaveLength(2);
    expect(icons.every(icon => icon.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('shows a trail of one step as the current page without a link', () => {
    const root = render([{ label: 'Home' }]);

    expect(root.querySelectorAll('a')).toHaveLength(0);
    expect(find(root, '[aria-current="page"]').textContent.trim()).toBe('Home');
  });

  it('shows a step without an address as text even when it is not the last', () => {
    const root = render([{ label: 'Group' }, { label: 'Page' }]);

    expect(root.querySelectorAll('a')).toHaveLength(0);
    expect(root.querySelectorAll('[aria-current]')).toHaveLength(1);
  });

  it('puts a separator after every step but the last, also after a step without an address (#1016/15)', () => {
    const root = render([{ label: 'Group' }, { label: 'Page' }]);

    expect(root.querySelectorAll('bx-icon')).toHaveLength(1);
    expect(find(root, 'li:first-child bx-icon')).not.toBeNull();
  });
});

describe('Breadcrumbs public density', () => {
  it('keeps every ancestor linked and the current page when density changes without enabling the admin compact trail', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(Breadcrumbs);
    fixture.componentRef.setInput('label', 'Breadcrumb');
    fixture.componentRef.setInput('items', TRAIL);
    const root = fixture.nativeElement as HTMLElement;
    for (const density of ['compact', 'default']) {
      fixture.componentRef.setInput('density', density);
      fixture.detectChanges();
      expect(root.getAttribute('data-density')).toBe(density === 'compact' ? density : null);
      expect(root.classList.contains('compact')).toBe(false);
      expect(Array.from(root.querySelectorAll('li'), item => item.textContent.trim())).toEqual([
        'Home',
        'Services',
        'Consulting',
      ]);
      expect(Array.from(root.querySelectorAll('a'), a => a.getAttribute('href'))).toEqual([
        '/en',
        '/en/services',
      ]);
      expect(root.querySelector('[aria-current]')?.textContent).toBe('Consulting');
    }
  });
});

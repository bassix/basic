import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterLink, provideRouter } from '@angular/router';

import { find } from '../../../testing/dom';

import { ActionBarLink } from './action-bar-link';

@Component({
  imports: [ActionBarLink, RouterLink],
  template: `<a bx-action-bar-link href="/admin/content">Content library</a>
    <a bx-action-bar-link variant="secondary" routerLink="/admin/content">Routed library</a>`,
})
class Host {}

describe('ActionBarLink', () => {
  it('styles the native anchor without replacing its href, focus target or modified clicks', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const links = root.querySelectorAll<HTMLAnchorElement>('a');
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link.getAttribute('href')).toBe('/admin/content');
      expect(link.getAttribute('data-variant')).toBe(
        link.textContent?.includes('Routed') ? 'secondary' : 'tertiary',
      );
      expect(link.tabIndex).toBe(0);
      expect(link.querySelector('button, a, [tabindex]')).toBeNull();
      for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) {
        const event = new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          [modifier]: true,
        });
        expect(link.dispatchEvent(event)).toBe(true);
        expect(event.defaultPrevented).toBe(false);
      }
    }
    expect(find(root, '.text').textContent).toBe('Content library');
  });
});

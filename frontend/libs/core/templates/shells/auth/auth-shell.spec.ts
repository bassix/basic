import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../../testing/dom';

import { AuthShell } from './auth-shell';

@Component({
  imports: [AuthShell],
  template: `
    <bx-auth-shell>
      <a brand href="/">Brand</a>
      <h1 heading>Sign in</h1>
      <form><label>Email <input type="email" /></label><button type="submit">Go</button></form>
      <a links href="/help">Help</a>
      <a links href="/privacy">Privacy</a>
    </bx-auth-shell>
  `,
})
class Host {}

@Component({ imports: [AuthShell], template: '<bx-auth-shell><p>Body</p></bx-auth-shell>' })
class Bare {}

describe('AuthShell', () => {
  it('uses the website frame by default and adds page gutters only for a standalone page', () => {
    const fixture = TestBed.createComponent(AuthShell);

    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.hasAttribute('data-page')).toBe(false);
    fixture.componentRef.setInput('page', true);
    fixture.detectChanges();
    expect(root.hasAttribute('data-page')).toBe(true);
  });

  it('puts brand above the card, heading and body in the card and the links below it', () => {
    const fixture = TestBed.createComponent(Host);

    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(Array.from(find(root, '.shell').children).map(child => child.className)).toEqual([
      'brand',
      'card',
      'links',
    ]);
    expect(find(root, '.brand a').textContent).toBe('Brand');
    expect(find(root, '.card .heading h1').textContent).toBe('Sign in');
    expect(find(root, '.card .body form input').getAttribute('type')).toBe('email');
    expect(Array.from(root.querySelectorAll('.links a')).map(link => link.textContent)).toEqual([
      'Help',
      'Privacy',
    ]);
  });

  it('keeps the tab order brand, form, links and adds no landmark', () => {
    const fixture = TestBed.createComponent(Host);

    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const stops = Array.from(root.querySelectorAll('a[href], input, button')).map(
      element => element.textContent?.trim() || element.tagName.toLowerCase(),
    );

    expect(stops).toEqual(['Brand', 'input', 'Go', 'Help', 'Privacy']);
    expect(root.querySelector('main, nav, aside, header, footer')).toBeNull();
  });

  it('hides the empty links area', () => {
    const fixture = TestBed.createComponent(Bare);

    fixture.detectChanges();

    expect(find(fixture.nativeElement as HTMLElement, '.links').children).toHaveLength(0);
  });
});

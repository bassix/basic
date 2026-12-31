import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';

import { ContentSection } from './content-section';

@Component({
  imports: [ContentSection],
  template: `<bx-content-section [textSide]="side()">
    <span heading>Pages are code</span>
    <span text>Every page is a component.</span>
    <i media>Picture</i>
  </bx-content-section>`,
})
class Host {
  public readonly side = signal<'left' | 'right'>('left');
}

describe('ContentSection', () => {
  it('shows heading and text beside the medium, text on the left by default', async () => {
    const fixture = TestBed.createComponent(Host);

    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(find(root, '.heading').textContent.trim()).toBe('Pages are code');
    expect(find(root, '.heading').getAttribute('aria-level')).toBe('2');
    expect(find(root, '.copy .text').textContent).toBe('Every page is a component.');
    expect(find(root, '.media').textContent).toBe('Picture');
    expect(find(root, 'bx-content-section').getAttribute('data-text-side')).toBe('left');
  });

  it('puts the text on the right when asked, for alternating sections', async () => {
    const fixture = TestBed.createComponent(Host);

    fixture.componentInstance.side.set('right');
    await fixture.whenStable();

    expect(
      find(fixture.nativeElement as HTMLElement, 'bx-content-section').getAttribute(
        'data-text-side',
      ),
    ).toBe('right');
  });
});

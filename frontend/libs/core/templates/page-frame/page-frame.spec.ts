import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { PageFrame } from './page-frame';

@Component({
  imports: [PageFrame],
  template: '<bx-page-frame><p>Body</p></bx-page-frame>',
})
class Host {}

describe('PageFrame', () => {
  it('projects its content into the frame element', () => {
    const fixture = TestBed.createComponent(Host);

    fixture.detectChanges();

    const frame = (fixture.nativeElement as HTMLElement).querySelector('bx-page-frame');

    expect(frame?.querySelector(':scope > p')?.textContent).toBe('Body');
  });
});

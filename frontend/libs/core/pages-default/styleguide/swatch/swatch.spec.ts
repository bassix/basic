import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { Swatch } from './swatch';

@Component({ imports: [Swatch], template: '<span [bxSwatch]="color()"></span>' })
class Host {
  public readonly color = signal('#2151da');
}

describe('Swatch', () => {
  it('sets the color of its element and follows the input', () => {
    const fixture = TestBed.createComponent(Host);

    fixture.detectChanges();
    const element = (fixture.nativeElement as HTMLElement).querySelector('span');

    expect(element?.style.color).toBe('rgb(33, 81, 218)');

    fixture.componentInstance.color.set('#ffffff');
    fixture.detectChanges();

    expect(element?.style.color).toBe('rgb(255, 255, 255)');
  });
});

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../testing/dom';
import { Button } from '../button/button';

import { ButtonGroup } from './button-group';

@Component({
  imports: [Button, ButtonGroup],
  template: `<bx-button-group label="Message actions">
    <bx-button>Send</bx-button>
    <bx-button variant="secondary">Save</bx-button>
  </bx-button-group>`,
})
class Host {}

describe('ButtonGroup', () => {
  function render(): HTMLElement {
    TestBed.configureTestingModule({
      providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
    });
    const fixture = TestBed.createComponent(Host);

    fixture.detectChanges();

    return find<HTMLElement>(fixture.nativeElement as HTMLElement, 'bx-button-group');
  }

  it('is a group with an accessible name', () => {
    const group = render();

    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-label')).toBe('Message actions');
  });

  it('contains the buttons, each one with its own tab stop', () => {
    const buttons = Array.from(render().querySelectorAll('button'));

    expect(buttons.map(button => button.textContent.trim())).toEqual(['Send', 'Save']);
    expect(buttons.every(button => button.tabIndex === 0)).toBe(true);
  });
});

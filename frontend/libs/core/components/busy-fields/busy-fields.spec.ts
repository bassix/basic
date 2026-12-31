import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { BusyFields } from './busy-fields';

@Component({
  imports: [BusyFields],
  template: '<fieldset [bxBusyFields]="busy()"><input /></fieldset><button>Elsewhere</button>',
})
class Host {
  public readonly busy = signal(false);
}

describe('BusyFields', () => {
  it('locks the fields while busy and gives the focus back unless it went elsewhere', async () => {
    const fixture = TestBed.createComponent(Host);
    const root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    await fixture.whenStable();
    const field = root.querySelector('input');
    const other = root.querySelector('button');
    if (!field || !other) throw new Error('fields missing');
    const run = async (meanwhile: () => void): Promise<void> => {
      field.focus();
      fixture.componentInstance.busy.set(true);
      await fixture.whenStable();
      expect(field.matches(':disabled')).toBe(true);
      meanwhile();
      fixture.componentInstance.busy.set(false);
      await fixture.whenStable();
      expect(field.matches(':disabled')).toBe(false);
    };

    // The browser drops the focus of a locked field; jsdom has to be told.
    await run(() => field.blur());
    expect(document.activeElement).toBe(field);
    await run(() => other.focus());
    expect(document.activeElement).toBe(other);
    root.remove();
  });
});

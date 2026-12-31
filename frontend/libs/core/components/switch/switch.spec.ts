import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { FormField, form } from '@angular/forms/signals';
import { By } from '@angular/platform-browser';

import { find } from '../../testing/dom';

import { Switch } from './switch';

@Component({
  imports: [Switch],
  template: `<bx-switch
    [(checked)]="on"
    [disabled]="isDisabled()"
    (touch)="touched.set(touched() + 1)"
    >E-mail notifications</bx-switch
  >`,
})
class Host {
  public readonly on = signal(false);
  public readonly isDisabled = signal(false);
  public readonly touched = signal(0);
}

@Component({
  imports: [Switch, FormField],
  template: `<bx-switch [formField]="settings.notify">Notify me</bx-switch>`,
})
class SignalFormsHost {
  public readonly model = signal({ notify: true });
  public readonly settings = form(this.model);
}

function render(): { fixture: ComponentFixture<Host>; host: Host; control: HTMLInputElement } {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    fixture,
    host: fixture.componentInstance,
    control: find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input'),
  };
}

describe('Switch', () => {
  it('is a native checkbox with the switch role, named by its text', () => {
    const { control } = render();

    expect(control.type).toBe('checkbox');
    expect(control.getAttribute('role')).toBe('switch');
    expect(control.labels?.[0]?.textContent).toContain('E-mail notifications');
    expect(control.tabIndex).toBe(0);
    expect(control.checked).toBe(false);
  });

  it('keeps the control in the page for keyboard and screen readers and draws the track as decoration', () => {
    const { fixture } = render();
    const track = (fixture.nativeElement as HTMLElement).querySelector('.track');

    expect(track?.getAttribute('aria-hidden')).toBe('true');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('input')?.hasAttribute('hidden'),
    ).toBe(false);
  });

  it('writes the state back to the model and follows model changes', () => {
    const { fixture, host, control } = render();

    control.click();
    fixture.detectChanges();

    expect(host.on()).toBe(true);

    host.on.set(false);
    fixture.detectChanges();

    expect(control.checked).toBe(false);
  });

  it('uses the native disabled attribute and blocks the toggle', () => {
    const { fixture, host, control } = render();

    host.isDisabled.set(true);
    fixture.detectChanges();
    control.click();

    expect(control.disabled).toBe(true);
    expect(host.on()).toBe(false);
  });

  it('emits touch on blur', () => {
    const { host, control } = render();

    control.dispatchEvent(new Event('blur'));

    expect(host.touched()).toBe(1);
  });

  it('works with signal forms: the checked state is the field value', async () => {
    const fixture = TestBed.createComponent(SignalFormsHost);

    fixture.detectChanges();
    await fixture.whenStable();

    const control = find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input');

    expect(control.checked).toBe(true);

    control.click();

    expect(fixture.componentInstance.model().notify).toBe(false);
  });
});

describe('Switch focus', () => {
  it('focus() moves focus to the native control', () => {
    const { fixture } = render();

    document.body.append(fixture.nativeElement as HTMLElement);
    (fixture.debugElement.query(By.directive(Switch)).componentInstance as Switch).focus();

    expect(document.activeElement).toBe(
      (fixture.nativeElement as HTMLElement).querySelector('input'),
    );

    (fixture.nativeElement as HTMLElement).remove();
  });
});

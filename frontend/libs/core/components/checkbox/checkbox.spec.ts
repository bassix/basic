import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { FormField, form } from '@angular/forms/signals';
import { By } from '@angular/platform-browser';

import { find } from '../../testing/dom';
import { FormFieldWrapper } from '../form-field/form-field';

import { Checkbox } from './checkbox';

@Component({
  imports: [Checkbox, FormFieldWrapper],
  template: `<bx-form-field [error]="error()">
    <bx-checkbox
      [(checked)]="checked"
      [disabled]="isDisabled()"
      [required]="isRequired()"
      [multiline]="multiline()"
      (touch)="touched.set(touched() + 1)"
      >Subscribe to the newsletter</bx-checkbox
    >
  </bx-form-field>`,
})
class Host {
  public readonly checked = signal(false);
  public readonly error = signal<string | undefined>(undefined);
  public readonly isDisabled = signal(false);
  public readonly isRequired = signal(false);
  public readonly multiline = signal(false);
  public readonly touched = signal(0);
}

@Component({
  imports: [Checkbox, FormField],
  template: `<bx-checkbox [formField]="settings.newsletter">Subscribe</bx-checkbox>`,
})
class SignalFormsHost {
  public readonly model = signal({ newsletter: true });
  public readonly settings = form(this.model);
}

function render(): { fixture: ComponentFixture<Host>; host: Host; box: HTMLInputElement } {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    fixture,
    host: fixture.componentInstance,
    box: find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input'),
  };
}

describe('Checkbox', () => {
  it('shows the third state until it is pressed', () => {
    const fixture = TestBed.createComponent(Checkbox);
    fixture.componentRef.setInput('indeterminate', true);
    fixture.detectChanges();
    const box = find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input');
    expect([box.checked, box.indeterminate]).toEqual([false, true]);
    box.click();
    expect([box.checked, box.indeterminate]).toEqual([true, false]);
    expect(fixture.componentInstance.checked()).toBe(true);
  });

  it('is a native checkbox named by its text, so a click on the text toggles it', () => {
    const { box } = render();

    expect(box.type).toBe('checkbox');
    expect(box.labels?.[0]?.textContent).toContain('Subscribe to the newsletter');
    expect(box.checked).toBe(false);
    expect(box.tabIndex).toBe(0);
  });

  it('writes the state back to the model and follows model changes', () => {
    const { fixture, host, box } = render();

    box.click();
    fixture.detectChanges();

    expect(host.checked()).toBe(true);

    host.checked.set(false);
    fixture.detectChanges();

    expect(box.checked).toBe(false);
  });

  it('uses the native disabled attribute and blocks the toggle', () => {
    const { fixture, host, box } = render();

    host.isDisabled.set(true);
    fixture.detectChanges();
    box.click();

    expect(box.disabled).toBe(true);
    expect(host.checked()).toBe(false);
  });

  it('is required and marked with an asterisk that screen readers skip', () => {
    const { fixture, host, box } = render();

    host.isRequired.set(true);
    fixture.detectChanges();

    expect(box.required).toBe(true);
    expect(find(fixture.nativeElement as HTMLElement, '.marker').getAttribute('aria-hidden')).toBe(
      'true',
    );
  });

  it('opts into a first-line layout with the marker directly inside the wrapping text', () => {
    const { fixture, host, box } = render();
    host.isRequired.set(true);
    fixture.detectChanges();
    expect(box.closest('label')?.classList.contains('multiline')).toBe(false);
    expect(box.closest('label')?.querySelector('.text .marker')).toBeNull();

    host.multiline.set(true);
    fixture.detectChanges();

    expect(box.closest('label')?.classList.contains('multiline')).toBe(true);
    expect(box.closest('label')?.querySelector('.text .marker')?.textContent).toBe('*');
    expect(box.closest('label')?.querySelectorAll('.marker')).toHaveLength(1);
    box.click();
    expect(host.checked()).toBe(true);
  });

  it('is invalid with the error message of the form field', () => {
    const { fixture, host, box } = render();

    host.error.set('Accept the terms to send the form.');
    fixture.detectChanges();

    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(box.getAttribute('aria-describedby')).toBe(
      find(fixture.nativeElement as HTMLElement, '.error').id,
    );
  });

  it('emits touch on blur', () => {
    const { host, box } = render();

    box.dispatchEvent(new Event('blur'));

    expect(host.touched()).toBe(1);
  });

  it('works with signal forms: the checked state is the field value', async () => {
    const fixture = TestBed.createComponent(SignalFormsHost);

    fixture.detectChanges();
    await fixture.whenStable();

    const box = find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input');

    expect(box.checked).toBe(true);

    box.click();

    expect(fixture.componentInstance.model().newsletter).toBe(false);
  });
});

describe('Checkbox focus', () => {
  it('focus() moves focus to the native control', () => {
    const { fixture } = render();

    document.body.append(fixture.nativeElement as HTMLElement);
    (fixture.debugElement.query(By.directive(Checkbox)).componentInstance as Checkbox).focus();

    expect(document.activeElement).toBe(
      (fixture.nativeElement as HTMLElement).querySelector('input'),
    );

    (fixture.nativeElement as HTMLElement).remove();
  });
});

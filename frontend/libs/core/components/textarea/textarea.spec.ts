import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';

import { find } from '../../testing/dom';
import { FormFieldWrapper } from '../form-field/form-field';

import { Textarea } from './textarea';

@Component({
  imports: [FormFieldWrapper, Textarea],
  template: `<bx-form-field label="Message" hint="Tell us what you need." [error]="error()">
    <bx-textarea
      [(value)]="value"
      [rows]="rows()"
      [disabled]="isDisabled()"
      [readonly]="isReadonly()"
      [required]="true"
      (touch)="touched.set(touched() + 1)"
    />
  </bx-form-field>`,
})
class Host {
  public readonly value = signal('Hello');
  public readonly rows = signal(4);
  public readonly error = signal<string | undefined>(undefined);
  public readonly isDisabled = signal(false);
  public readonly isReadonly = signal(false);
  public readonly touched = signal(0);
}

function render(): { fixture: ComponentFixture<Host>; host: Host; area: HTMLTextAreaElement } {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    fixture,
    host: fixture.componentInstance,
    area: find<HTMLTextAreaElement>(fixture.nativeElement as HTMLElement, 'textarea'),
  };
}

describe('Textarea', () => {
  it('is a native textarea named by its label and described by the help text', () => {
    const { fixture, area } = render();
    const hint = (fixture.nativeElement as HTMLElement).querySelector('.hint');

    expect(area.labels?.[0]?.textContent).toContain('Message');
    expect(area.getAttribute('aria-describedby')).toBe(hint?.id);
    expect(area.value).toBe('Hello');
    expect(area.rows).toBe(4);
    expect(area.required).toBe(true);
  });

  it('writes typing back to the model and follows model changes', () => {
    const { fixture, host, area } = render();

    area.value = 'Hello again';
    area.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(host.value()).toBe('Hello again');

    host.value.set('Hello');
    fixture.detectChanges();

    expect(area.value).toBe('Hello');
  });

  it('takes the number of rows', () => {
    const { fixture, host, area } = render();

    host.rows.set(8);
    fixture.detectChanges();

    expect(area.rows).toBe(8);
  });

  it('uses the native disabled and read-only attributes', () => {
    const { fixture, host, area } = render();

    host.isDisabled.set(true);
    host.isReadonly.set(true);
    fixture.detectChanges();

    expect(area.disabled).toBe(true);
    expect(area.readOnly).toBe(true);
  });

  it('is invalid with the error message of the form field, linked after the help text', () => {
    const { fixture, host, area } = render();

    host.error.set('Write at least one sentence.');
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;

    expect(area.getAttribute('aria-invalid')).toBe('true');
    expect(area.getAttribute('aria-describedby')).toBe(
      `${root.querySelector('.hint')?.id} ${root.querySelector('.error')?.id}`,
    );
  });

  it('emits touch when the field loses focus', () => {
    const { host, area } = render();

    area.dispatchEvent(new Event('blur'));

    expect(host.touched()).toBe(1);
  });
});

describe('Textarea focus', () => {
  it('focus() moves focus to the native control', () => {
    const { fixture } = render();

    document.body.append(fixture.nativeElement as HTMLElement);
    (fixture.debugElement.query(By.directive(Textarea)).componentInstance as Textarea).focus();

    expect(document.activeElement).toBe(
      (fixture.nativeElement as HTMLElement).querySelector('textarea'),
    );

    (fixture.nativeElement as HTMLElement).remove();
  });
});

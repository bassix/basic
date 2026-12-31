import { Component, computed, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { FormField, disabled, form, required } from '@angular/forms/signals';
import { By } from '@angular/platform-browser';

import { find } from '../../testing/dom';
import { FormFieldWrapper } from '../form-field/form-field';

import { Input, type InputType } from './input';

@Component({
  imports: [FormFieldWrapper, Input],
  template: `<bx-form-field label="Name" [error]="error()">
    <bx-input
      [type]="type()"
      [step]="step()"
      [ariaLabel]="ariaLabel()"
      [(value)]="value"
      [disabled]="isDisabled()"
      [readonly]="isReadonly()"
      [invalid]="isInvalid()"
      [required]="isRequired()"
      placeholder="Ada Lovelace"
      (touch)="touched.set(touched() + 1)"
    />
  </bx-form-field>`,
})
class Host {
  public readonly type = signal<InputType>('text');
  public readonly step = signal<number | string | undefined>(undefined);
  public readonly ariaLabel = signal<string | undefined>(undefined);
  public readonly value = signal('Ada');
  public readonly error = signal<string | undefined>(undefined);
  public readonly isDisabled = signal(false);
  public readonly isReadonly = signal(false);
  public readonly isInvalid = signal(false);
  public readonly isRequired = signal(false);
  public readonly touched = signal(0);
}

@Component({
  imports: [FormFieldWrapper, FormField, Input],
  template: `<bx-form-field label="Name" [error]="message()"
    ><bx-input [formField]="contact.name"
  /></bx-form-field>`,
})
class UntouchedHost {
  public readonly contact = form(signal({ name: '' }), path => required(path.name));
  public readonly message = computed(() =>
    this.contact.name().touched() ? 'Enter your name.' : undefined,
  );
}

@Component({
  imports: [FormFieldWrapper, FormField, Input],
  template: `<bx-form-field label="Name"><bx-input [formField]="contact.name" /></bx-form-field>`,
})
class SignalFormsHost {
  public readonly model = signal({ name: 'Ada', locked: false });
  public readonly contact = form(this.model, path => {
    required(path.name);
    disabled(path.name, ({ valueOf }) => valueOf(path.locked));
  });
}

function render(): { fixture: ComponentFixture<Host>; host: Host; input: HTMLInputElement } {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    fixture,
    host: fixture.componentInstance,
    input: find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input'),
  };
}

describe('Input', () => {
  it('is a native text input named by its label, with the value of the model', () => {
    const { input } = render();

    expect(input.type).toBe('text');
    expect(input.value).toBe('Ada');
    expect(input.labels?.[0]?.textContent).toContain('Name');
    expect(input.getAttribute('placeholder')).toBe('Ada Lovelace');
    expect(input.tabIndex).toBe(0);
  });

  it('forwards an optional accessible name while preserving the visible label', () => {
    const { fixture, host, input } = render();

    expect(input.getAttribute('aria-label')).toBeNull();
    host.ariaLabel.set('Name for the newsletter');
    fixture.detectChanges();

    expect(input.getAttribute('aria-label')).toBe('Name for the newsletter');
    expect(input.labels?.[0]?.textContent?.trim()).toBe('Name');

    host.ariaLabel.set(undefined);
    fixture.detectChanges();
    expect(input.getAttribute('aria-label')).toBeNull();
  });

  it('writes what the visitor types back to the model and follows model changes', () => {
    const { fixture, host, input } = render();

    input.value = 'Grace Hopper';
    input.dispatchEvent(new Event('input'));

    fixture.detectChanges();

    expect(host.value()).toBe('Grace Hopper');

    host.value.set('Ada');
    fixture.detectChanges();

    expect(input.value).toBe('Ada');
  });

  it('forwards an optional character limit to the native input', () => {
    const fixture = TestBed.createComponent(Input);
    fixture.detectChanges();
    const input = find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input');
    expect(input.getAttribute('maxlength')).toBeNull();
    fixture.componentRef.setInput('characterLimit', 250);
    fixture.detectChanges();
    expect(input.maxLength).toBe(250);
    fixture.componentRef.setInput('characterLimit', null);
    fixture.detectChanges();
    expect(input.getAttribute('maxlength')).toBeNull();
  });

  it.each<InputType>(['text', 'email', 'password', 'tel', 'url', 'number', 'date', 'time'])(
    'offers the native type %s',
    type => {
      const { fixture, host, input } = render();

      host.type.set(type);
      fixture.detectChanges();

      expect(input.type).toBe(type);
    },
  );

  it('uses the native disabled and read-only attributes', () => {
    const { fixture, host, input } = render();

    host.isDisabled.set(true);
    host.isReadonly.set(true);
    fixture.detectChanges();

    expect(input.disabled).toBe(true);
    expect(input.readOnly).toBe(true);
  });

  it('in a form field sets aria-invalid from the error message, never without one', () => {
    const { fixture, host, input } = render();

    expect(input.getAttribute('aria-invalid')).toBeNull();

    host.isInvalid.set(true);
    fixture.detectChanges();

    expect(input.getAttribute('aria-invalid')).toBeNull();

    host.isInvalid.set(false);
    host.error.set('Enter your name.');
    fixture.detectChanges();

    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(
      (fixture.nativeElement as HTMLElement).querySelector('.error')?.id,
    );
  });

  it('without a form field sets aria-invalid from its own invalid input', () => {
    const fixture = TestBed.createComponent(Input);

    fixture.detectChanges();
    const input = find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input');

    expect(input.getAttribute('aria-invalid')).toBeNull();

    fixture.componentRef.setInput('invalid', true);
    fixture.detectChanges();

    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('is required through its own input as well as through the form field', () => {
    const { fixture, host, input } = render();

    host.isRequired.set(true);
    fixture.detectChanges();

    expect(input.required).toBe(true);
  });

  it('emits touch when the field loses focus', () => {
    const { host, input } = render();

    input.dispatchEvent(new Event('blur'));

    expect(host.touched()).toBe(1);
  });
});

describe('Input with signal forms', () => {
  function renderForm(): { fixture: ComponentFixture<SignalFormsHost>; input: HTMLInputElement } {
    const fixture = TestBed.createComponent(SignalFormsHost);

    fixture.detectChanges();

    return {
      fixture,
      input: find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input'),
    };
  }

  it('shows an empty required field without an error until the person left it', async () => {
    const fixture = TestBed.createComponent(UntouchedHost);

    fixture.detectChanges();
    await fixture.whenStable();
    const input = find<HTMLInputElement>(fixture.nativeElement as HTMLElement, 'input');

    expect(fixture.componentInstance.contact.name().invalid()).toBe(true);
    expect(input.getAttribute('aria-invalid')).toBeNull();

    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    await fixture.whenStable();

    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('shows the value of the form field and writes typing back to the model', async () => {
    const { fixture, input } = renderForm();

    await fixture.whenStable();

    expect(input.value).toBe('Ada');

    input.value = 'Grace';
    input.dispatchEvent(new Event('input'));

    expect(fixture.componentInstance.model().name).toBe('Grace');
  });

  it('takes required and disabled from the form field logic', async () => {
    const { fixture, input } = renderForm();

    await fixture.whenStable();

    expect(input.required).toBe(true);
    expect(input.disabled).toBe(false);

    fixture.componentInstance.model.set({ name: 'Ada', locked: true });
    await fixture.whenStable();

    expect(input.disabled).toBe(true);
  });
});

describe('Input number step', () => {
  it('forwards the step: "any" accepts a decimal that the default step of 1 rejects', () => {
    const { fixture, host, input } = render();

    host.type.set('number');
    host.value.set('1234.5');
    fixture.detectChanges();

    expect(input.hasAttribute('step')).toBe(false);
    expect(input.validity.stepMismatch).toBe(true);
    expect(input.checkValidity()).toBe(false);

    host.step.set('any');
    fixture.detectChanges();

    expect(input.getAttribute('step')).toBe('any');
    expect(input.validity.stepMismatch).toBe(false);
    expect(input.checkValidity()).toBe(true);

    host.step.set(0.1);
    fixture.detectChanges();

    expect(input.getAttribute('step')).toBe('0.1');
    expect(input.checkValidity()).toBe(true);
  });
});

describe('Input focus', () => {
  it('focus() moves focus to the native input', () => {
    const { fixture, input } = render();

    document.body.append(fixture.nativeElement as HTMLElement);
    (fixture.debugElement.query(By.directive(Input)).componentInstance as Input).focus();

    expect(document.activeElement).toBe(input);

    (fixture.nativeElement as HTMLElement).remove();
  });

  it('is the control that signal forms focus: focusBoundControl() lands on the native input', async () => {
    const fixture = TestBed.createComponent(SignalFormsHost);

    document.body.append(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.componentInstance.contact.name().focusBoundControl();

    expect(document.activeElement).toBe(
      (fixture.nativeElement as HTMLElement).querySelector('input'),
    );

    (fixture.nativeElement as HTMLElement).remove();
  });
});

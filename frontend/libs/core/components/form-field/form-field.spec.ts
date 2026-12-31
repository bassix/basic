import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { Checkbox } from '../checkbox/checkbox';
import { Input } from '../input/input';
import { RadioGroup } from '../radio-group/radio-group';

import { FormFieldWrapper } from './form-field';

@Component({
  imports: [FormFieldWrapper, Input],
  template:
    '<p id="outside">Hint</p><bx-form-field label="Search" describedById="outside"><bx-input /></bx-form-field>',
})
class Described {}

@Component({
  imports: [Checkbox, FormFieldWrapper, Input, RadioGroup],
  template: `
    <bx-form-field id="first" [label]="label()" [hint]="hint()" [error]="error()" [required]="required()">
      <bx-input />
    </bx-form-field>
    <bx-form-field id="second" label="Other"><bx-input /></bx-form-field>
    <bx-form-field id="group" label="Reply by" hint="Pick one." [error]="groupError()">
      <bx-radio-group [options]="options" />
    </bx-form-field>
    <bx-form-field id="check" [error]="'Accept the terms.'" [required]="true">
      <bx-checkbox>I accept the terms</bx-checkbox>
    </bx-form-field>
  `,
})
class Host {
  public readonly label = signal('E-mail address');
  public readonly hint = signal<string | undefined>(undefined);
  public readonly error = signal<string | undefined>(undefined);
  public readonly required = signal(false);
  public readonly groupError = signal<string | undefined>(undefined);
  public readonly options = [
    { value: 'a', label: 'E-mail' },
    { value: 'b', label: 'Phone' },
  ];
}

function render(): { fixture: ComponentFixture<Host>; host: Host; root: HTMLElement } {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return { fixture, host: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
}

const field = (root: HTMLElement, id: string): HTMLElement => find<HTMLElement>(root, `#${id}`);
const control = (root: HTMLElement, id: string): HTMLInputElement =>
  find<HTMLInputElement>(field(root, id), 'input');

describe('FormFieldWrapper', () => {
  it('names the control with the label: for and id are tied, and a click on the label reaches the field', () => {
    const { root } = render();
    const input = control(root, 'first');
    const label = field(root, 'first').querySelector('label');

    expect(label?.getAttribute('for')).toBe(input.id);
    expect(input.id).not.toBe('');
    expect(input.labels?.[0]).toBe(label);
    expect(label?.textContent).toContain('E-mail address');
  });

  it('gives every field its own ids', () => {
    const { root } = render();
    const ids = ['first', 'second'].map(id => control(root, id).id);

    expect(new Set(ids).size).toBe(2);
  });

  it('has neither description nor invalid state while the field is valid, and keeps the live region ready', () => {
    const { root } = render();
    const input = control(root, 'first');

    expect(input.getAttribute('aria-describedby')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(field(root, 'first').querySelector('[aria-live="polite"]')?.textContent.trim()).toBe('');
  });

  it('links the help text to the control with aria-describedby', () => {
    const { fixture, host, root } = render();

    host.hint.set('We never share it.');
    fixture.detectChanges();

    const hint = field(root, 'first').querySelector('.hint');

    expect(hint?.textContent).toBe('We never share it.');
    expect(control(root, 'first').getAttribute('aria-describedby')).toBe(hint?.id);
  });

  it('adds the id of outside text to aria-describedby', () => {
    TestBed.configureTestingModule({});
    const fixture = TestBed.createComponent(Described);

    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement)
        .querySelector('input')
        ?.getAttribute('aria-describedby'),
    ).toBe('outside');
  });

  it('marks the control invalid and links the error message, after the help text', () => {
    const { fixture, host, root } = render();

    host.hint.set('We never share it.');
    host.error.set('The e-mail address needs an @.');
    fixture.detectChanges();

    const input = control(root, 'first');
    const hint = field(root, 'first').querySelector('.hint');
    const error = field(root, 'first').querySelector('.error');

    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(`${hint?.id} ${error?.id}`);
    expect(error?.textContent).toContain('The e-mail address needs an @.');
    expect(error?.closest('[aria-live="polite"]')).not.toBeNull();
    expect(error?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    host.error.set(undefined);
    fixture.detectChanges();

    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(field(root, 'first').querySelector('.error')).toBeNull();
  });

  it('marks a required field for everyone: the required attribute and a visual asterisk hidden from screen readers', () => {
    const { fixture, host, root } = render();

    expect(control(root, 'first').required).toBe(false);
    expect(field(root, 'first').querySelector('.marker')).toBeNull();

    host.required.set(true);
    fixture.detectChanges();

    expect(control(root, 'first').required).toBe(true);
    expect(field(root, 'first').querySelector('.marker')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('leaves the label to the legend of a radio group and wires the group instead of a field', () => {
    const { fixture, host, root } = render();

    host.groupError.set('Pick a way to reply.');
    fixture.detectChanges();

    const group = field(root, 'group').querySelector('fieldset');

    expect(field(root, 'group').querySelector('label.label')).toBeNull();
    expect(group?.getAttribute('role')).toBe('radiogroup');
    expect(group?.querySelector('legend')?.textContent).toContain('Reply by');
    expect(group?.getAttribute('aria-invalid')).toBe('true');
    expect(group?.getAttribute('aria-describedby')).toBe(
      [
        field(root, 'group').querySelector('.hint')?.id,
        field(root, 'group').querySelector('.error')?.id,
      ].join(' '),
    );
  });

  it('leaves the label to the text of a checkbox and still wires the error', () => {
    const { root } = render();
    const box = control(root, 'check');
    const error = field(root, 'check').querySelector('.error');

    expect(field(root, 'check').querySelector('label.label')).toBeNull();
    expect(box.labels?.[0]?.textContent).toContain('I accept the terms');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(box.getAttribute('aria-describedby')).toBe(error?.id);
    expect(box.required).toBe(true);
  });
});

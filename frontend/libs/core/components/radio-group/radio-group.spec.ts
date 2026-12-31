import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { FormField, form } from '@angular/forms/signals';
import { By } from '@angular/platform-browser';

import { FormFieldWrapper } from '../form-field/form-field';

import { RadioGroup, type RadioOption } from './radio-group';

@Component({
  imports: [FormFieldWrapper, RadioGroup],
  template: `<bx-form-field label="Reply by" hint="Use the arrow keys." [error]="error()" [required]="true">
      <bx-radio-group [options]="options" [layout]="layout()" [attr.data-density]="density()" [(value)]="value" [disabled]="isDisabled()" (touch)="touched.set(touched() + 1)" />
    </bx-form-field>
    <bx-radio-group label="Standalone" [options]="options" name="chosen" />
    <button type="button" id="outside">outside</button>`,
})
class Host {
  public readonly options: RadioOption[] = [
    { value: 'email', label: 'E-mail' },
    { value: 'phone', label: 'Phone' },
    { value: 'post', label: 'Post', disabled: true },
  ];
  public readonly value = signal('email');
  public readonly layout = signal<'auto' | 'column' | 'row'>('auto');
  public readonly density = signal<'comfortable' | 'compact'>('comfortable');
  public readonly error = signal<string | undefined>(undefined);
  public readonly isDisabled = signal(false);
  public readonly touched = signal(0);
}

@Component({
  imports: [RadioGroup, FormField],
  template: `<bx-radio-group label="Reply by" [options]="options" [formField]="contact.reply" />`,
})
class SignalFormsHost {
  public readonly options: RadioOption[] = [
    { value: 'email', label: 'E-mail' },
    { value: 'phone', label: 'Phone' },
  ];
  public readonly model = signal({ reply: 'phone' });
  public readonly contact = form(this.model);
}

function render(): { fixture: ComponentFixture<Host>; host: Host; root: HTMLElement } {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return { fixture, host: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
}

const radios = (root: HTMLElement): HTMLInputElement[] =>
  Array.from(root.querySelector('fieldset')?.querySelectorAll('input') ?? []);

describe('RadioGroup', () => {
  it('is a radio group named by its legend, made of native radio inputs', () => {
    const { root } = render();
    const group = root.querySelector('fieldset');

    expect(group?.getAttribute('role')).toBe('radiogroup');
    expect(group?.querySelector('legend')?.textContent).toContain('Reply by');
    expect(radios(root).map(radio => radio.type)).toEqual(['radio', 'radio', 'radio']);
    expect(radios(root).map(radio => radio.labels?.[0]?.textContent.trim())).toEqual([
      'E-mail',
      'Phone',
      'Post',
    ]);
  });

  it('puts all radios in one native group: one name and one checked radio, which gives the single tab stop and the arrow keys', () => {
    const { root } = render();
    const group = radios(root);

    expect(new Set(group.map(radio => radio.name)).size).toBe(1);
    expect(group[0]?.name).not.toBe('');
    expect(group.map(radio => radio.checked)).toEqual([true, false, false]);
  });

  it('gives each group its own native name unless a name is given', () => {
    const { root } = render();
    const others = Array.from(
      root.querySelectorAll('bx-radio-group')[1]?.querySelectorAll('input') ?? [],
    );

    expect(others.map(radio => radio.name)).toEqual(['chosen', 'chosen', 'chosen']);
    expect(radios(root)[0]?.name).not.toBe('chosen');
  });

  it('writes the choice back to the model and follows model changes', () => {
    const { fixture, host, root } = render();

    radios(root)[1]?.click();
    fixture.detectChanges();

    expect(host.value()).toBe('phone');
    expect(radios(root).map(radio => radio.checked)).toEqual([false, true, false]);

    host.value.set('email');
    fixture.detectChanges();

    expect(radios(root).map(radio => radio.checked)).toEqual([true, false, false]);
  });

  it('disables single options and the whole group natively', () => {
    const { fixture, host, root } = render();

    expect(radios(root).map(radio => radio.disabled)).toEqual([false, false, true]);

    host.isDisabled.set(true);
    fixture.detectChanges();

    expect(root.querySelector('fieldset')?.disabled).toBe(true);
  });

  it('is invalid and required for assistive technology, with the description of the form field', () => {
    const { fixture, host, root } = render();

    host.error.set('Pick a way to reply.');
    fixture.detectChanges();

    const group = root.querySelector('fieldset');

    expect(group?.getAttribute('aria-required')).toBe('true');
    expect(group?.getAttribute('aria-invalid')).toBe('true');
    expect(group?.getAttribute('aria-describedby')).toBe(
      `${root.querySelector('.hint')?.id} ${root.querySelector('.error')?.id}`,
    );
  });

  it('uses the label input as its legend when it stands alone', () => {
    const { root } = render();

    expect(
      root.querySelectorAll('bx-radio-group')[1]?.querySelector('legend')?.textContent,
    ).toContain('Standalone');
  });

  it('emits touch when focus leaves the group, not when it moves inside', () => {
    const { host, root } = render();
    const [first, second] = radios(root);

    first?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: second }));

    expect(host.touched()).toBe(0);

    second?.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: root.querySelector('#outside') }),
    );

    expect(host.touched()).toBe(1);
  });

  it('works with signal forms: the checked radio is the field value', async () => {
    const fixture = TestBed.createComponent(SignalFormsHost);

    fixture.detectChanges();
    await fixture.whenStable();

    const inputs = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('input'));

    expect(inputs.map(radio => radio.checked)).toEqual([false, true]);

    inputs[0]?.click();

    expect(fixture.componentInstance.model().reply).toBe('email');
  });
});

describe('RadioGroup required and focus', () => {
  it('a required group is invalid natively until one radio is chosen', () => {
    const { fixture, host, root } = render();

    host.value.set('');
    fixture.detectChanges();

    const group = radios(root);

    expect(group.every(radio => radio.required)).toBe(true);
    expect(group.map(radio => radio.validity.valueMissing)).toEqual([true, true, true]);
    expect(group[0]?.checkValidity()).toBe(false);

    group[1]?.click();
    fixture.detectChanges();

    expect(group.map(radio => radio.validity.valueMissing)).toEqual([false, false, false]);
    expect(group[0]?.checkValidity()).toBe(true);
  });

  it('a group that is not required has no required radios', () => {
    const { root } = render();
    const standalone = Array.from(
      root.querySelectorAll('bx-radio-group')[1]?.querySelectorAll('input') ?? [],
    );

    expect(standalone.some(radio => radio.required)).toBe(false);
    expect(standalone[0]?.checkValidity()).toBe(true);
  });

  it('focus() moves focus to the checked radio, or to the first enabled one when none is checked', () => {
    const { fixture, host, root } = render();

    document.body.append(root);
    host.value.set('phone');
    fixture.detectChanges();
    (fixture.debugElement.query(By.directive(RadioGroup)).componentInstance as RadioGroup).focus();

    expect(document.activeElement).toBe(radios(root)[1]);

    host.value.set('');
    fixture.detectChanges();
    (document.activeElement as HTMLElement).blur();
    (fixture.debugElement.query(By.directive(RadioGroup)).componentInstance as RadioGroup).focus();

    expect(document.activeElement).toBe(radios(root)[0]);

    root.remove();
  });
});

describe('RadioGroup layout', () => {
  it.each(['auto', 'column', 'row'] as const)(
    '%s preserves the separate legend, native group, selection and error association across densities',
    layout => {
      const { fixture, host, root } = render();
      host.layout.set(layout);
      host.error.set('Choose a reply.');
      for (const density of ['comfortable', 'compact'] as const) {
        host.density.set(density);
        fixture.detectChanges();
        const group = root.querySelector('bx-radio-group');
        expect(group?.getAttribute('data-layout')).toBe(layout);
        expect(group?.getAttribute('data-density')).toBe(density);
        expect(group?.querySelector('legend + .choices')?.querySelectorAll('input')).toHaveLength(
          3,
        );
        expect(group?.querySelector('.choices legend')).toBeNull();
        expect(radios(root).map(radio => radio.required)).toEqual([true, true, true]);
        expect(root.querySelector('fieldset')?.getAttribute('aria-describedby')).toContain(
          root.querySelector('.error')?.id,
        );
        radios(root)[1]?.click();
        fixture.detectChanges();
        expect(host.value()).toBe('phone');
        expect(radios(root).map(radio => radio.checked)).toEqual([false, true, false]);
      }
    },
  );
});

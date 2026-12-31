import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ChangeDetectorRef, Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';

import { find } from '../../testing/dom';
import { FormFieldWrapper } from '../form-field/form-field';

import { Select, type SelectOption } from './select';

@Component({
  imports: [FormFieldWrapper, Select],
  template: `<bx-form-field label="Topic" [error]="error()">
    <bx-select
      [options]="options"
      [placeholder]="placeholder()"
      [(value)]="value"
      [disabled]="isDisabled()"
      (touch)="touched.set(touched() + 1)"
    />
  </bx-form-field>`,
})
class Host {
  public options: SelectOption[] = [
    { value: 'general', label: 'General question' },
    { value: 'support', label: 'Support' },
    { value: 'press', label: 'Press', disabled: true },
  ];
  public readonly value = signal('');
  public readonly placeholder = signal('Choose a topic');
  public readonly error = signal<string | undefined>(undefined);
  public readonly isDisabled = signal(false);
  public readonly touched = signal(0);
}

function render(): { fixture: ComponentFixture<Host>; host: Host; select: HTMLSelectElement } {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    fixture,
    host: fixture.componentInstance,
    select: find<HTMLSelectElement>(fixture.nativeElement as HTMLElement, 'select'),
  };
}

describe('Select', () => {
  it('titles the select with the full text of the chosen option, so an ellipsis hides nothing', () => {
    const { fixture, host, select } = render();

    expect(select.getAttribute('title')).toBeNull();

    host.value.set('general');
    fixture.detectChanges();

    expect(select.getAttribute('title')).toBe('General question');
  });

  it('is a native select named by its label, with the placeholder first and then the options', () => {
    const { select } = render();

    expect(select.labels?.[0]?.textContent).toContain('Topic');
    expect(Array.from(select.options).map(option => option.textContent.trim())).toEqual([
      'Choose a topic',
      'General question',
      'Support',
      'Press',
    ]);
    expect(select.value).toBe('');
    expect(select.options[3]?.disabled).toBe(true);
  });

  it('has no placeholder option without a placeholder once a value is chosen', () => {
    const { fixture, host, select } = render();

    host.placeholder.set('');
    host.value.set('general');
    fixture.detectChanges();

    expect(select.options).toHaveLength(3);
  });

  it('writes the choice back to the model and follows model changes', () => {
    const { fixture, host, select } = render();

    select.value = 'support';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(host.value()).toBe('support');

    host.value.set('general');
    fixture.detectChanges();

    expect(select.value).toBe('general');
  });

  it('uses the native disabled attribute', () => {
    const { fixture, host, select } = render();

    host.isDisabled.set(true);
    fixture.detectChanges();

    expect(select.disabled).toBe(true);
  });

  it('is invalid with the error message of the form field', () => {
    const { fixture, host, select } = render();

    host.error.set('Choose a topic so that we can answer.');
    fixture.detectChanges();

    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(select.getAttribute('aria-describedby')).toBe(
      (fixture.nativeElement as HTMLElement).querySelector('.error')?.id,
    );
  });

  it('hides the chevron from assistive technology and emits touch on blur', () => {
    const { fixture, host, select } = render();

    select.dispatchEvent(new Event('blur'));

    expect(host.touched()).toBe(1);
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('svg')?.getAttribute('aria-hidden'),
    ).toBe('true');
  });
});

describe('Select focus', () => {
  it('focus() moves focus to the native control', () => {
    const { fixture } = render();

    document.body.append(fixture.nativeElement as HTMLElement);
    (fixture.debugElement.query(By.directive(Select)).componentInstance as Select).focus();

    expect(document.activeElement).toBe(
      (fixture.nativeElement as HTMLElement).querySelector('select'),
    );

    (fixture.nativeElement as HTMLElement).remove();
  });
});

describe('Select model and display', () => {
  it('without a placeholder an empty model shows an empty, disabled first option, never a choice the model does not hold', () => {
    const { fixture, host, select } = render();

    host.placeholder.set('');
    fixture.detectChanges();

    expect(host.value()).toBe('');
    expect(select.value).toBe('');
    expect(select.selectedOptions[0]?.textContent.trim()).toBe('');
    expect(select.options[0]?.disabled).toBe(true);
    expect(select.options).toHaveLength(4);
  });

  it('follows the model and shows the empty option again after a reset or an unknown value', () => {
    const { fixture, host, select } = render();

    host.placeholder.set('');
    host.value.set('support');
    fixture.detectChanges();

    expect(select.value).toBe('support');
    expect(select.options).toHaveLength(3);

    host.value.set('');
    fixture.detectChanges();

    expect(select.value).toBe('');
    expect(host.value()).toBe('');

    host.value.set('does-not-exist');
    fixture.detectChanges();

    expect(select.value).toBe('');
  });

  it('keeps the selection and updates its label when options are replaced and reordered', () => {
    const { fixture, host, select } = render();

    host.placeholder.set('');
    host.value.set('support');
    fixture.detectChanges();

    host.options = [
      { value: 'press', label: 'Press', disabled: true },
      { value: 'support', label: 'Technical support' },
      { value: 'general', label: 'General question' },
    ];
    fixture.debugElement.injector.get(ChangeDetectorRef).markForCheck();
    fixture.detectChanges();

    expect(host.value()).toBe('support');
    expect(select.value).toBe('support');
    expect(select.selectedOptions[0]?.textContent.trim()).toBe('Technical support');
    expect(select.getAttribute('title')).toBe('Technical support');
    expect(Array.from(select.options, option => option.value)).toEqual([
      'press',
      'support',
      'general',
    ]);
  });

  it('shows an empty choice when the selected option disappears and restores it when it returns', () => {
    const { fixture, host, select } = render();

    host.placeholder.set('');
    host.value.set('support');
    fixture.detectChanges();

    host.options = [{ value: 'general', label: 'General question' }];
    fixture.debugElement.injector.get(ChangeDetectorRef).markForCheck();
    fixture.detectChanges();

    expect(host.value()).toBe('support');
    expect(select.value).toBe('');
    expect(select.selectedOptions[0]?.textContent.trim()).toBe('');
    expect(select.selectedOptions[0]?.disabled).toBe(true);
    expect(select.getAttribute('title')).toBeNull();

    host.options = [
      { value: 'general', label: 'General question' },
      { value: 'support', label: 'Restored support' },
    ];
    fixture.debugElement.injector.get(ChangeDetectorRef).markForCheck();
    fixture.detectChanges();

    expect(host.value()).toBe('support');
    expect(select.value).toBe('support');
    expect(select.selectedOptions[0]?.textContent.trim()).toBe('Restored support');
    expect(select.getAttribute('title')).toBe('Restored support');
    expect(Array.from(select.options, option => option.value)).toEqual(['general', 'support']);
  });

  it('is empty-valued natively while nothing is chosen, so a required select is invalid until a choice is made', () => {
    const { fixture, host, select } = render();

    host.placeholder.set('');
    fixture.detectChanges();
    select.required = true;

    expect(select.validity.valueMissing).toBe(true);

    select.value = 'general';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(host.value()).toBe('general');
    expect(select.validity.valueMissing).toBe(false);
  });

  it('with a placeholder an empty model stays empty and shows the placeholder', () => {
    const { fixture, host, select } = render();

    fixture.detectChanges();

    expect(host.value()).toBe('');
    expect(select.value).toBe('');
    expect(select.selectedOptions[0]?.textContent.trim()).toBe('Choose a topic');
    expect(select.options[0]?.disabled).toBe(false);
  });
});

describe('Select surface and density cascade', () => {
  const scss = readFileSync(join(__dirname, 'select.scss'), 'utf8').replace(/\s+/g, ' ');
  const fills: Record<string, string> = {
    'bg-transparent': 'transparent',
    'bg-surface-container-low': 'filled',
  };

  // jsdom ignores selector specificity, so the cascade is decided here: every `:host(...) .control` rule of select.scss
  // that sets a background and matches the host competes by specificity (classes and attributes in the host
  // selector; `.control` and `:host` are equal for all of them), then by order, as in the browser
  function background(attributes: Record<string, string>): string {
    const host = document.createElement('bx-select');
    host.className = 'contact-presentation';
    for (const [name, value] of Object.entries(attributes)) {
      host.setAttribute(name, value);
    }
    let winner = { fill: 'transparent', specificity: 0 };
    for (const match of scss.matchAll(/:host\(([^{]+?)\) \.control \{ @apply ([^}]*)\}/g)) {
      const selector = match[1] ?? '';
      const fill = match[2]?.split(/[; ]+/).find(utility => utility in fills);
      const specificity = (selector.match(/[.[]/g) ?? []).length;
      if (fill && host.matches(`bx-select${selector}`) && specificity >= winner.specificity) {
        winner = { fill: fills[fill] ?? '', specificity };
      }
    }

    return winner.fill;
  }

  it.each([
    ['outlined', 'comfortable', 'transparent'],
    ['outlined', 'compact', 'transparent'],
    ['filled', 'comfortable', 'filled'],
    ['filled', 'compact', 'filled'],
  ])('%s surface in %s density is %s', (surface, density, expected) => {
    expect(background({ 'data-surface': surface, 'data-density': density })).toBe(expected);
  });

  it('keeps the comfortable fill without a surface, as before', () => {
    expect(background({ 'data-density': 'comfortable' })).toBe('filled');
  });
});

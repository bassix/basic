import { Component, Injectable } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import {
  type Translation,
  type TranslocoLoader,
  provideTransloco,
  provideTranslocoScope,
} from '@jsverse/transloco';

import { find } from '../../../testing/dom';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideForms } from './styleguide-forms';
import { StyleguideUpload } from './styleguide-upload';

/** The sections this part renders. */
const FORMS_SECTIONS = [
  { anchor: 'forms' },
  { anchor: 'forms-choices' },
  { anchor: 'forms-search' },
] as const;

// the texts of the components (core.json) come from the app's loader at run time
@Injectable()
class CoreTexts implements TranslocoLoader {
  public getTranslation(): Promise<Translation> {
    return import('@basic/i18n/en/core.json').then(module => module.default as Translation);
  }
}

@Component({
  imports: [StyleguideForms, StyleguideUpload],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-forms /><bx-styleguide-upload /><bx-styleguide-forms optionExamples />',
})
class Host {}

async function render(): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });
  const fixture = TestBed.createComponent(Host);

  await fixture.whenStable();
  fixture.detectChanges();

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('StyleguideForms', () => {
  let snapshot: HTMLElement;
  beforeAll(async () => {
    // Only DOM inspections share this snapshot; interactive tests at the end create fresh fixtures.
    snapshot = (await render()).root.cloneNode(true) as HTMLElement;
    TestBed.resetTestingModule();
  });

  it('documents the upload box with ready and disabled controls, a limit hint and code', () => {
    const root = snapshot;
    const section = find(root, '#forms-upload');
    expect(section.querySelector('h2')?.textContent).toBe('File upload');
    expect(
      Array.from(
        section.querySelectorAll<HTMLButtonElement>('bx-file-drop button'),
        button => button.disabled,
      ),
    ).toEqual([false, true, false, true]);
    expect(
      [...section.querySelectorAll('.drop-zone')].map(zone => zone.classList.contains('large')),
    ).toEqual([false, false, true, true]);
    expect(section.querySelector('.hint')?.textContent).toContain(
      'Allowed: PDF, up to 3 files of 10 MB each.',
    );
    expect(section.querySelector('code')?.textContent).toContain('(filesChosen)="attach($event)"');
  });

  it('gives every section a heading, a "When to use" line, an example, collapsible code and a keyboard list', () => {
    const root = snapshot;

    for (const { anchor } of FORMS_SECTIONS) {
      const section = root.querySelector(`bx-styleguide-section > section#${anchor}`);

      expect({ anchor, found: section !== null }).toEqual({ anchor, found: true });
      expect(section?.querySelector('h2')?.textContent?.trim().length).toBeGreaterThan(3);
      expect(section?.querySelector('.when')?.textContent?.trim().length).toBeGreaterThan(20);
      expect(section?.querySelector('.example')?.children.length).toBeGreaterThan(0);
      expect({ anchor, code: section?.querySelector('details pre code') !== null }).toEqual({
        anchor,
        code: true,
      });
      expect(section?.querySelectorAll('bx-styleguide-notes li').length).toBeGreaterThanOrEqual(3);
    }
  });

  it('shows no missing translation: no text of the part is a raw key', () => {
    const root = snapshot;

    expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    expect(root.textContent).not.toMatch(/\b(button|link|search)\.[a-z]+\b/);
  });

  describe('state matrices', () => {
    const FULL = [
      'Normal',
      'Hover',
      'Focus',
      'Disabled',
      'Read-only',
      'Required',
      'Help text',
      'Error with message',
    ];
    const NO_READONLY = FULL.filter(state => state !== 'Read-only');
    const matrices: [string, string, string[]][] = [
      ['input', 'input', FULL],
      ['textarea', 'textarea', FULL],
      ['select', 'select', NO_READONLY],
      ['checkbox', 'input[type="checkbox"]', ['Normal', 'Checked', ...NO_READONLY.slice(1)]],
      ['radio', 'input[type="radio"]', NO_READONLY],
      [
        'switch',
        'input[role="switch"]',
        ['Normal', 'Checked', 'Hover', 'Focus', 'Disabled', 'Help text'],
      ],
      ['search', 'input[type="search"]', NO_READONLY],
    ];

    it.each(matrices)('%s shows every applicable state, in order', (control, _selector, states) => {
      const root = snapshot;
      const cells = Array.from(root.querySelectorAll(`[data-testid="states-${control}"] .cell`));

      expect(cells.map(cell => cell.querySelector('.state')?.textContent?.trim())).toEqual(states);
    });

    it.each(matrices)(
      '%s names every example, also the checkbox and switch by their text',
      (control, selector) => {
        const root = snapshot;

        for (const cell of Array.from(
          root.querySelectorAll(`[data-testid="states-${control}"] .cell`),
        )) {
          const field = cell.querySelector<HTMLInputElement>(selector);
          const name =
            control === 'radio'
              ? cell.querySelector('legend')?.textContent
              : field?.labels?.[0]?.textContent;

          expect({ control, named: (name ?? '').trim().length > 2 }).toEqual({
            control,
            named: true,
          });
        }
      },
    );

    /** The cell of one state of one control: the native control(s), the help text and the error message. */
    const cellOf = (root: HTMLElement, control: string, state: string): HTMLElement => {
      const cell = Array.from(
        root.querySelectorAll<HTMLElement>(`[data-testid="states-${control}"] .cell`),
      ).find(item => item.querySelector('.state')?.textContent?.trim() === state);

      if (!cell) {
        throw new Error(`no ${state} example of ${control}`);
      }

      return cell;
    };

    it.each([
      ['input', 'input'],
      ['textarea', 'textarea'],
      ['select', 'select'],
      ['checkbox', 'input'],
      ['search', 'input'],
    ])('%s: disabled, required, help text and error are native and linked', (control, selector) => {
      const root = snapshot;
      const native = (state: string): HTMLInputElement =>
        find<HTMLInputElement>(cellOf(root, control, state), selector);

      expect(native('Disabled').disabled).toBe(true);
      expect(native('Required').required).toBe(true);
      // the normal example binds none of the states
      expect(native('Normal').disabled).toBe(false);
      expect(native('Normal').required).toBe(false);
      expect(native('Normal').getAttribute('aria-describedby')).toBeNull();
      expect(native('Normal').getAttribute('aria-invalid')).toBeNull();
      expect(native('Help text').getAttribute('aria-describedby')).toBe(
        find(cellOf(root, control, 'Help text'), '.hint').id,
      );
      expect(native('Error with message').getAttribute('aria-invalid')).toBe('true');
      expect(native('Error with message').getAttribute('aria-describedby')).toBe(
        find(cellOf(root, control, 'Error with message'), '.error').id,
      );
    });

    it.each([
      ['input', 'input'],
      ['textarea', 'textarea'],
    ])(
      '%s: the Read-only example is read-only natively and no other example is',
      (control, selector) => {
        const root = snapshot;
        const cells = Array.from(
          root.querySelectorAll<HTMLElement>(`[data-testid="states-${control}"] .cell`),
        );
        const readonly = cells.map(
          cell => find<HTMLInputElement | HTMLTextAreaElement>(cell, selector).readOnly,
        );
        const states = cells.map(cell => cell.querySelector('.state')?.textContent?.trim());

        expect(readonly).toEqual(states.map(state => state === 'Read-only'));
        expect(readonly.filter(Boolean)).toHaveLength(1);
      },
    );

    it('gives every search field a distinct, non-empty landmark name', () => {
      const root = snapshot;
      const names = Array.from(root.querySelectorAll('[role="search"]')).map(landmark =>
        landmark.getAttribute('aria-label'),
      );

      expect(names).toHaveLength(8);
      expect(names.every(name => (name ?? '').trim().length > 2)).toBe(true);
      expect(new Set(names).size).toBe(names.length);
      expect(names).toContain('Search the site: Error with message');
    });

    it('radio: the group is disabled, required, described and invalid like a field', () => {
      const root = snapshot;
      const group = (state: string): HTMLFieldSetElement =>
        find<HTMLFieldSetElement>(cellOf(root, 'radio', state), 'fieldset');

      expect(group('Disabled').disabled).toBe(true);
      expect(group('Required').getAttribute('aria-required')).toBe('true');
      expect(
        Array.from(group('Required').querySelectorAll('input')).every(radio => radio.required),
      ).toBe(true);
      expect(group('Help text').getAttribute('aria-describedby')).toBe(
        find(cellOf(root, 'radio', 'Help text'), '.hint').id,
      );
      expect(group('Error with message').getAttribute('aria-invalid')).toBe('true');
      expect(group('Error with message').getAttribute('aria-describedby')).toBe(
        find(cellOf(root, 'radio', 'Error with message'), '.error').id,
      );
    });

    it('switch: off, on, disabled and described; it has no required or error example', () => {
      const root = snapshot;
      const control = (state: string): HTMLInputElement =>
        find<HTMLInputElement>(cellOf(root, 'switch', state), 'input');

      expect(control('Normal').checked).toBe(false);
      expect(control('Checked').checked).toBe(true);
      expect(control('Disabled').disabled).toBe(true);
      expect(control('Help text').getAttribute('aria-describedby')).toBe(
        find(cellOf(root, 'switch', 'Help text'), '.hint').id,
      );
      expect(root.querySelector('[data-testid="states-switch"] .error')).toBeNull();
    });

    it('checkbox: the checked example is checked', () => {
      const root = snapshot;

      expect(find<HTMLInputElement>(cellOf(root, 'checkbox', 'Checked'), 'input').checked).toBe(
        true,
      );
    });

    it.each(['input', 'textarea', 'select', 'checkbox', 'radio', 'switch', 'search'])(
      '%s: hover and focus are forced for the style guide',
      control => {
        const root = snapshot;
        const forced = (state: string): string | null =>
          cellOf(root, control, state)
            .querySelector(
              `bx-${control === 'radio' ? 'radio-group' : control === 'search' ? 'search-field' : control}`,
            )
            ?.getAttribute('data-state') ?? null;

        expect(forced('Hover')).toBe('hover');
        expect(forced('Focus')).toBe('focus');
        expect(forced('Normal')).toBeNull();
      },
    );
  });

  it('shows the input types of the form catalogue, each named by a label, with a step that allows the decimal number', () => {
    const root = snapshot;
    const inputs = Array.from(
      root.querySelectorAll<HTMLInputElement>('[data-testid="types"] input'),
    );

    expect(inputs.map(input => input.type)).toEqual([
      'text',
      'email',
      'password',
      'tel',
      'url',
      'number',
      'date',
      'time',
    ]);
    expect(inputs.every(input => (input.labels?.[0]?.textContent?.trim().length ?? 0) > 1)).toBe(
      true,
    );

    const number = inputs[5];

    expect(number?.getAttribute('step')).toBe('any');
    expect(number?.checkValidity()).toBe(true);
    expect(inputs.every(input => input.checkValidity())).toBe(true);
  });

  it('shows the textarea and the select with a label, the select with its options', () => {
    const root = snapshot;
    const select = find<HTMLSelectElement>(root, '[data-testid="states-select"] select');

    expect(find<HTMLTextAreaElement>(root, '#forms textarea').labels?.[0]?.textContent).toContain(
      'Message',
    );
    expect(select.labels?.[0]?.textContent).toContain('Topic');
    expect(select.options).toHaveLength(4);
  });

  it('shows the Material outline field next to ours', () => {
    const root = snapshot;

    expect(
      root.querySelector('#forms mat-form-field.mat-form-field-appearance-outline'),
    ).not.toBeNull();
    expect(
      root.querySelector<HTMLInputElement>('#forms mat-form-field input')?.labels?.[0]?.textContent,
    ).toContain('Name');
  });

  it('shows checkbox, radio group and switch with their states, all named', () => {
    const root = snapshot;
    const checkboxes = Array.from(
      root.querySelectorAll<HTMLInputElement>(
        '#forms-choices .live input[type="checkbox"]:not([role])',
      ),
    );
    const radios = Array.from(
      root.querySelectorAll<HTMLInputElement>('#forms-choices .live input[type="radio"]'),
    );
    const switches = Array.from(
      root.querySelectorAll<HTMLInputElement>('#forms-choices .live input[role="switch"]'),
    );

    expect(checkboxes.map(box => [box.checked, box.disabled, box.required])).toEqual([
      [true, false, false],
      [false, false, false],
      [true, true, false],
      [false, false, true],
    ]);
    expect(checkboxes[3]?.getAttribute('aria-invalid')).toBe('true');
    expect(radios.map(radio => radio.checked)).toEqual([true, false, false]);
    expect(new Set(radios.map(radio => radio.name)).size).toBe(1);
    expect(switches.map(item => [item.checked, item.disabled])).toEqual([
      [true, false],
      [false, false],
      [true, true],
    ]);

    for (const control of [...checkboxes, ...radios, ...switches]) {
      expect(control.labels?.[0]?.textContent?.trim().length).toBeGreaterThan(2);
    }
  });

  it('scopes explicit and automatic radio layouts independently of density', async () => {
    const { root } = await render();
    const groups = Array.from(root.querySelectorAll('#forms-radio-layout bx-radio-group'));
    expect(groups.map(group => group.getAttribute('data-layout'))).toEqual([
      'row',
      'column',
      'auto',
      'auto',
    ]);
    expect(groups.map(group => group.getAttribute('data-density'))).toEqual([
      'comfortable',
      'compact',
      'comfortable',
      'compact',
    ]);
    expect(groups.map(group => group.querySelector('legend')?.textContent?.trim())).toEqual([
      'Reply by',
      'Reply by',
      'Reply by',
      'Reply by',
    ]);
    for (const group of groups) {
      expect(
        Array.from(
          group.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
          input => input.value,
        ),
      ).toEqual(['email', 'phone', 'post']);
    }
  });

  it('shows the selected radio and follows a change', async () => {
    const { fixture, root } = await render();
    const radios = Array.from(
      root.querySelectorAll<HTMLInputElement>('#forms-choices .live input[type="radio"]'),
    );
    const output = root.querySelector('[data-testid="reply"]');

    expect(output?.textContent).toContain('email');

    radios[1]?.click();
    fixture.detectChanges();

    expect(output?.textContent).toContain('phone');
  });

  it('shows the search field and reports what was searched', async () => {
    const { fixture, root } = await render();
    const input = find<HTMLInputElement>(root, '#forms-search .live input');
    const output = root.querySelector('[data-testid="searched"]');

    expect(root.querySelector('#forms-search .live [role="search"]')).not.toBeNull();
    expect(input.labels?.[0]?.textContent).toContain('Search the site');
    expect(output?.textContent?.trim()).toBe('');

    input.value = 'opening hours';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    root
      .querySelector('#forms-search .live form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();

    expect(output?.textContent).toContain('opening hours');
  });
});

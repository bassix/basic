import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../testing/dom';
import { FormFieldWrapper } from '../form-field/form-field';
import { Input } from '../input/input';

import { Tooltip } from './tooltip';

@Component({
  imports: [Tooltip],
  template: `<bx-tooltip text="The price includes 19 % VAT."><button type="button">Price</button></bx-tooltip>
    <button id="other" type="button">Other</button>`,
})
class Host {}

async function render(): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement }> {
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();
  await fixture.whenStable();
  document.body.append(fixture.nativeElement as HTMLElement);

  return { fixture, root: fixture.nativeElement as HTMLElement };
}

const bubble = (root: HTMLElement): HTMLElement => find(root, '[role="tooltip"]');
const visible = (root: HTMLElement): boolean => bubble(root).hasAttribute('data-open');

async function fire(
  fixture: ComponentFixture<Host>,
  target: EventTarget,
  event: Event,
): Promise<void> {
  target.dispatchEvent(event);
  await fixture.whenStable();
  fixture.detectChanges();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('Tooltip', () => {
  it('has a bubble with the tooltip role that is hidden at first', async () => {
    const { root } = await render();

    expect(bubble(root).textContent.trim()).toBe('The price includes 19 % VAT.');
    expect(visible(root)).toBe(false);
  });

  it('describes the control inside with aria-describedby, so the text is read after the name', async () => {
    const { root } = await render();

    expect(find(root, 'button').getAttribute('aria-describedby')).toBe(bubble(root).id);
    expect(find(root, '#other').hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows on hover and hides when the pointer leaves', async () => {
    const { fixture, root } = await render();
    const host = find(root, 'bx-tooltip');

    await fire(fixture, host, new MouseEvent('mouseenter'));

    expect(visible(root)).toBe(true);

    await fire(fixture, host, new MouseEvent('mouseleave'));

    expect(visible(root)).toBe(false);
  });

  it('shows on keyboard focus and hides on blur, without taking the focus', async () => {
    const { fixture, root } = await render();
    const button = find<HTMLButtonElement>(root, 'button');

    button.focus();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(visible(root)).toBe(true);
    expect(document.activeElement).toBe(button);

    find<HTMLButtonElement>(root, '#other').focus();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(visible(root)).toBe(false);
  });

  it('stays while the pointer moves from the control onto the bubble (it is inside the same element)', async () => {
    const { root } = await render();

    expect(find(root, 'bx-tooltip').contains(bubble(root))).toBe(true);
  });

  it('stays visible while either the pointer or the focus is on the control', async () => {
    const { fixture, root } = await render();
    const host = find(root, 'bx-tooltip');

    find<HTMLButtonElement>(root, 'button').focus();
    await fire(fixture, host, new MouseEvent('mouseenter'));
    await fire(fixture, host, new MouseEvent('mouseleave'));

    expect(visible(root)).toBe(true);
  });

  it('is dismissed by Escape without moving the focus, and comes back with the next hover', async () => {
    const { fixture, root } = await render();
    const button = find<HTMLButtonElement>(root, 'button');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

    button.focus();
    fixture.detectChanges();
    await fire(fixture, button, escape);

    expect(visible(root)).toBe(false);
    expect(escape.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button);

    // leaving the control ends the dismissal: the next hover shows the hint again
    button.blur();
    await fire(fixture, find(root, 'bx-tooltip'), new MouseEvent('mouseenter'));

    expect(visible(root)).toBe(true);
  });

  it('leaves Escape alone while no tooltip is shown, so a dialog around it still closes', async () => {
    const { fixture, root } = await render();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

    await fire(fixture, find(root, '#other'), escape);

    expect(escape.defaultPrevented).toBe(false);
  });
});

@Component({
  imports: [FormFieldWrapper, Input, Tooltip],
  template: `<bx-form-field label="Name" [hint]="hint()" [error]="error()">
    <bx-tooltip text="Your full name"><bx-input /></bx-tooltip>
  </bx-form-field>`,
})
class FieldHost {
  public readonly hint = signal<string | undefined>('We never share it.');
  public readonly error = signal<string | undefined>(undefined);
}

describe('Tooltip inside a form field', () => {
  async function settle(fixture: ComponentFixture<FieldHost>): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    // the observer that puts the tooltip id back runs after the change
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
  }
  const ids = (root: HTMLElement): string[] =>
    (find(root, 'input').getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);

  it('keeps the hint and the error of the field and adds only its own id, whatever the field does later', async () => {
    TestBed.configureTestingModule({
      providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
    });
    const fixture = TestBed.createComponent(FieldHost);
    const root = fixture.nativeElement as HTMLElement;

    await settle(fixture);

    const tip = find(root, '[role="tooltip"]').id;
    const hint = find(root, 'p.hint').id;

    expect(ids(root)).toEqual([hint, tip]);

    fixture.componentInstance.error.set('Enter your name.');
    await settle(fixture);

    expect(ids(root)).toEqual([hint, find(root, 'p.error').id, tip]);

    fixture.componentInstance.error.set(undefined);
    fixture.componentInstance.hint.set(undefined);
    await settle(fixture);

    expect(ids(root)).toEqual([tip]);

    fixture.componentInstance.hint.set('Back again.');
    await settle(fixture);

    expect(ids(root)).toEqual([find(root, 'p.hint').id, tip]);
  });
});

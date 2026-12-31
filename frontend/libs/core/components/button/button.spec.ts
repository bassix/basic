import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../testing/dom';
import { replay } from '../../testing/replay';

import { Button, type ButtonSize, type ButtonVariant } from './button';

@Component({
  imports: [Button],
  template: `<form (submit)="submitted.set(submitted() + 1); $event.preventDefault()">
    <bx-button
      [variant]="variant()"
      [size]="size()"
      [type]="type()"
      [icon]="icon()"
      [iconEnd]="iconEnd()"
      [loading]="loading()"
      [disabled]="disabled()"
      [pressed]="pressed()"
      [expanded]="expanded()"
      [needsJavaScript]="needsJavaScript()"
      (click)="clicks.set(clicks() + 1)"
      >Send</bx-button
    >
  </form>`,
})
class Host {
  public readonly variant = signal<ButtonVariant>('primary');
  public readonly size = signal<ButtonSize>('md');
  public readonly type = signal<'button' | 'submit'>('button');
  public readonly icon = signal<'send' | undefined>(undefined);
  public readonly iconEnd = signal(false);
  public readonly loading = signal(false);
  public readonly disabled = signal(false);
  public readonly pressed = signal<boolean | undefined>(undefined);
  public readonly expanded = signal<boolean | undefined>(undefined);
  public readonly needsJavaScript = signal(false);
  public readonly clicks = signal(0);
  public readonly submitted = signal(0);
}

function render(): { fixture: ComponentFixture<Host>; host: Host; button: HTMLButtonElement } {
  TestBed.configureTestingModule({
    providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
  });
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  const button = (fixture.nativeElement as HTMLElement).querySelector('button');

  if (!button) {
    throw new Error('no button rendered');
  }

  return { fixture, host: fixture.componentInstance, button };
}

describe('Button', () => {
  it('blocks a replayed click while loading', () => {
    const { fixture, host, button } = render();
    host.loading.set(true);
    fixture.detectChanges();
    replay(button, new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(host.clicks()).toBe(0);
  });

  it('marks script-only actions with the shared no-script visibility pattern only when requested', () => {
    const { fixture, host } = render();
    const element = find(fixture.nativeElement as HTMLElement, 'bx-button');
    expect(element.classList.contains('bx-needs-js')).toBe(false);
    host.needsJavaScript.set(true);
    fixture.detectChanges();
    expect(element.classList.contains('bx-needs-js')).toBe(true);
  });
  it('forwards expanded on the native button and omits it when undefined', () => {
    const { fixture, host, button } = render();
    for (const value of [undefined, true, false, undefined]) {
      host.expanded.set(value);
      fixture.detectChanges();
      expect(button.getAttribute('aria-expanded')).toBe(value === undefined ? null : String(value));
    }
  });
  it('is a native button of type button with its text as the accessible name', () => {
    const { button } = render();

    expect(button.type).toBe('button');
    expect(button.textContent).toContain('Send');
    expect(button.disabled).toBe(false);
    expect(button.tabIndex).toBe(0);
  });

  it.each<ButtonVariant>(['primary', 'secondary', 'tertiary', 'danger'])(
    'marks the %s variant on the host',
    variant => {
      const { fixture, host } = render();

      host.variant.set(variant);
      fixture.detectChanges();

      expect(
        find(fixture.nativeElement as HTMLElement, 'bx-button').getAttribute('data-variant'),
      ).toBe(variant);
    },
  );

  it.each<ButtonSize>(['sm', 'md', 'lg'])('marks the %s size on the host', size => {
    const { fixture, host } = render();

    host.size.set(size);
    fixture.detectChanges();

    expect(find(fixture.nativeElement as HTMLElement, 'bx-button').getAttribute('data-size')).toBe(
      size,
    );
  });

  it('shows an icon before the text, or after it with iconEnd, decorative in both places', () => {
    const { fixture, host, button } = render();

    host.icon.set('send');
    fixture.detectChanges();

    expect(button.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
    expect(button.firstElementChild?.nextElementSibling?.tagName).toBe('BX-ICON');

    host.iconEnd.set(true);
    fixture.detectChanges();

    expect(button.lastElementChild?.previousElementSibling?.tagName).toBe('BX-ICON');
    expect(button.querySelectorAll('svg')).toHaveLength(1);
  });

  it('uses the native disabled attribute and passes no click on', () => {
    const { fixture, host, button } = render();

    host.disabled.set(true);
    fixture.detectChanges();
    button.click();

    expect(button.disabled).toBe(true);
    expect(host.clicks()).toBe(0);
  });

  it('passes a click on when it is enabled', () => {
    const { host, button } = render();

    button.click();

    expect(host.clicks()).toBe(1);
  });

  describe('pressed', () => {
    it('forwards true and false as aria-pressed on the native button', () => {
      const { fixture, host, button } = render();

      host.pressed.set(true);
      fixture.detectChanges();

      expect(button.getAttribute('aria-pressed')).toBe('true');

      host.pressed.set(false);
      fixture.detectChanges();

      expect(button.getAttribute('aria-pressed')).toBe('false');
    });

    it('sets no aria-pressed attribute without the input or when it is undefined again', () => {
      const { fixture, host, button } = render();

      expect(button.hasAttribute('aria-pressed')).toBe(false);

      host.pressed.set(true);
      fixture.detectChanges();
      host.pressed.set(undefined);
      fixture.detectChanges();

      expect(button.hasAttribute('aria-pressed')).toBe(false);
    });
  });

  describe('loading', () => {
    it('sets aria-busy, stays focusable (not disabled) and announces the loading text', () => {
      const { fixture, host, button } = render();

      expect(button.getAttribute('aria-busy')).toBeNull();

      host.loading.set(true);
      fixture.detectChanges();

      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(button.disabled).toBe(false);
      expect(button.querySelector('[aria-live="polite"]')?.textContent).toContain('button.loading');
      expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    });

    it('blocks activation: no click reaches the consumer and no form is submitted', () => {
      const { fixture, host, button } = render();

      host.type.set('submit');
      host.loading.set(true);
      fixture.detectChanges();
      button.click();

      expect(host.clicks()).toBe(0);
      expect(host.submitted()).toBe(0);

      host.loading.set(false);
      fixture.detectChanges();
      button.click();

      expect(host.clicks()).toBe(1);
      expect(host.submitted()).toBe(1);
    });
  });

  it('takes an explicit accessible name for a button without text', () => {
    TestBed.configureTestingModule({
      providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
    });
    const fixture = TestBed.createComponent(Button);

    fixture.componentRef.setInput('label', 'Close');
    fixture.componentRef.setInput('icon', 'close');
    fixture.detectChanges();

    expect(find(fixture.nativeElement as HTMLElement, 'button').getAttribute('aria-label')).toBe(
      'Close',
    );
  });
});

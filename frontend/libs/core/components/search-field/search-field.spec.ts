import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../testing/dom';
import { FormFieldWrapper } from '../form-field/form-field';

import { SearchField } from './search-field';

@Component({
  imports: [SearchField],
  template: `<bx-search-field
    label="Search the site"
    placeholder="Search"
    [(value)]="query"
    [disabled]="isDisabled()"
    (submitted)="searched.set($event)"
  />`,
})
class Host {
  public readonly query = signal('');
  public readonly isDisabled = signal(false);
  public readonly searched = signal<string | null>(null);
}

@Component({
  imports: [FormFieldWrapper, SearchField],
  template: `<bx-form-field label="Find a page"><bx-search-field label="ignored" /></bx-form-field>`,
})
class WrappedHost {}

function render(): {
  fixture: ComponentFixture<Host>;
  host: Host;
  root: HTMLElement;
  input: HTMLInputElement;
} {
  TestBed.configureTestingModule({
    providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
  });
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  const root = fixture.nativeElement as HTMLElement;

  return {
    fixture,
    host: fixture.componentInstance,
    root,
    input: find<HTMLInputElement>(root, 'input'),
  };
}

function type(fixture: ComponentFixture<Host>, input: HTMLInputElement, text: string): void {
  input.value = text;
  input.dispatchEvent(new Event('input'));
  fixture.detectChanges();
}

describe('SearchField', () => {
  it('is a search landmark with a text field named by the required label', () => {
    const { root, input } = render();

    expect(root.querySelector('form')?.getAttribute('role')).toBe('search');
    expect(input.type).toBe('search');
    expect(input.labels?.[0]?.textContent).toContain('Search the site');
    expect(input.getAttribute('placeholder')).toBe('Search');
  });

  it('has a submit button with an accessible name and no clear button while the field is empty', () => {
    const { root } = render();
    const buttons = Array.from(root.querySelectorAll('button'));

    expect(buttons.map(button => button.type)).toEqual(['submit']);
    expect(buttons[0]?.getAttribute('aria-label')).toBe('search.submit');
    expect(buttons[0]?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('submits the text through the native form and does not reload the page', () => {
    const { fixture, host, root, input } = render();
    expect(root.querySelector('form')?.method).toBe('post');
    expect(root.querySelector('form')?.getAttribute('action')).toBe('#');

    type(fixture, input, 'opening hours');

    const event = new Event('submit', { bubbles: true, cancelable: true });

    root.querySelector('form')?.dispatchEvent(event);

    expect(host.searched()).toBe('opening hours');
    expect(host.query()).toBe('opening hours');
    expect(event.defaultPrevented).toBe(true);
  });

  it('shows a clear button once there is text; it empties the field and returns focus to it', () => {
    const { fixture, host, root, input } = render();
    const field = fixture.debugElement.query(By.directive(SearchField))
      .componentInstance as SearchField;
    const submitted = jest.fn();
    const subscription = field.submitted.subscribe(submitted);

    try {
      document.body.append(root);
      type(fixture, input, 'opening hours');
      expect(submitted).not.toHaveBeenCalled();

      const clear = find<HTMLButtonElement>(root, 'button[type="button"]');

      expect(clear.getAttribute('aria-label')).toBe('search.clear');

      clear.click();
      fixture.detectChanges();

      expect(host.query()).toBe('');
      expect(input.value).toBe('');
      expect(root.querySelector('button[type="button"]')).toBeNull();
      expect(document.activeElement).toBe(input);
      expect(submitted).not.toHaveBeenCalled();

      const event = new Event('submit', { bubbles: true, cancelable: true });

      find<HTMLFormElement>(root, 'form').dispatchEvent(event);

      expect(submitted).toHaveBeenCalledTimes(1);
      expect(submitted).toHaveBeenCalledWith('');
      expect(event.defaultPrevented).toBe(true);
    } finally {
      subscription.unsubscribe();
      root.remove();
    }
  });

  it('emits touch once when the field loses focus, and never submits on its own', () => {
    const { fixture, host, input } = render();
    const field = fixture.debugElement.query(By.directive(SearchField))
      .componentInstance as SearchField;
    const touched = jest.fn();
    const submitted = jest.fn();
    const touchSubscription = field.touch.subscribe(touched);
    const submitSubscription = field.submitted.subscribe(submitted);

    try {
      type(fixture, input, 'opening hours');
      expect(touched).not.toHaveBeenCalled();
      expect(submitted).not.toHaveBeenCalled();

      input.dispatchEvent(new Event('blur'));

      expect(touched).toHaveBeenCalledTimes(1);
      expect(submitted).not.toHaveBeenCalled();
      expect(host.query()).toBe('opening hours');
    } finally {
      touchSubscription.unsubscribe();
      submitSubscription.unsubscribe();
    }
  });

  it('disables the field and the submit button natively and offers no clear button', () => {
    const { fixture, host, root, input } = render();

    type(fixture, input, 'x');
    host.isDisabled.set(true);
    fixture.detectChanges();

    expect(input.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    expect(root.querySelector('button[type="button"]')).toBeNull();
  });

  it('takes its name from the surrounding form field instead of rendering a second label', () => {
    TestBed.configureTestingModule({
      providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
    });
    const fixture = TestBed.createComponent(WrappedHost);

    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const input = find<HTMLInputElement>(root, 'input');

    expect(root.querySelectorAll('label')).toHaveLength(1);
    expect(input.labels?.[0]?.textContent).toContain('Find a page');
  });
});

describe('SearchField focus', () => {
  it('focus() moves focus to the native control', () => {
    const { fixture } = render();

    document.body.append(fixture.nativeElement as HTMLElement);
    (
      fixture.debugElement.query(By.directive(SearchField)).componentInstance as SearchField
    ).focus();

    expect(document.activeElement).toBe(
      (fixture.nativeElement as HTMLElement).querySelector('input'),
    );

    (fixture.nativeElement as HTMLElement).remove();
  });
});

@Component({
  imports: [SearchField],
  template: `<form (submit)="search.submit($event)"><bx-search-field #search [embedded]="true" label="Find mail" (submitted)="value = $event" /></form>`,
})
class EmbeddedHost {
  public value = '';
}

describe('SearchField embedded form', () => {
  it('uses one native form for Enter and the search button', () => {
    TestBed.configureTestingModule({
      providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
    });
    const fixture = TestBed.createComponent(EmbeddedHost);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const input = find<HTMLInputElement>(root, 'input');
    input.value = 'invoice';
    input.dispatchEvent(new Event('input'));
    expect(root.querySelectorAll('form')).toHaveLength(1);
    root
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(fixture.componentInstance.value).toBe('invoice');
    expect(root.querySelector('button[type=submit]')?.closest('form')).toBe(
      root.querySelector('form'),
    );
  });
});

describe('SearchField landmark name', () => {
  function landmark(inputs: Record<string, string>): string | null {
    TestBed.configureTestingModule({
      providers: [provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } })],
    });
    const fixture = TestBed.createComponent(SearchField);

    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }

    fixture.detectChanges();

    return find(fixture.nativeElement as HTMLElement, '[role="search"]').getAttribute('aria-label');
  }

  it('is the label by default, so the landmark has a name', () => {
    expect(landmark({ label: 'Search the site' })).toBe('Search the site');
  });

  it('can be set apart when several search fields share a page', () => {
    expect(landmark({ label: 'Search the site', landmarkLabel: 'Search the site: Hover' })).toBe(
      'Search the site: Hover',
    );
  });
});

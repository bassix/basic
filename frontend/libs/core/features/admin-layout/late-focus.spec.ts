import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { clickBeside } from '../../testing/dom';

import { PersonWatch } from './late-focus';

describe('watching the person while a focus waits', () => {
  const view = signal('first');
  const field = document.createElement('input');
  let person: PersonWatch;

  beforeEach(() => {
    view.set('first');
    document.body.append(field);
    person = TestBed.runInInjectionContext(() => new PersonWatch(() => view()));
  });
  afterEach(() => {
    field.remove();
    jest.restoreAllMocks();
  });
  const press = (key: string): boolean =>
    field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

  it.each([
    ['Shift', false],
    ['AltGraph', false],
    ['Tab', true],
  ])('takes %s alone for an action: %s', (key, acted) => {
    field.focus();
    person.start();
    press(key);
    expect(person.goneOn()).toBe(acted);
  });

  it('takes a lost focus for gone on only when the person looks at another view', () => {
    person.start();
    clickBeside(field);
    expect(person.goneOn()).toBe(false);
    view.set('another');
    expect(person.goneOn()).toBe(true);
  });

  it('takes another view alone for gone on, as after the Back button of the browser', () => {
    field.focus();
    person.start();
    expect(person.goneOn()).toBe(false);
    view.set('another');
    expect(person.goneOn()).toBe(true);
  });

  it('forgets what was done in a dialog, but not that the view is another one', () => {
    field.focus();
    person.start();
    press('a');
    person.forget();
    expect(person.goneOn()).toBe(false);
    view.set('another');
    person.forget();
    expect(person.goneOn()).toBe(true);
  });

  it('does not count what the page changes itself, unless the person has gone on before', async () => {
    person.start();
    await person.own(() => view.set('changed at once'));
    expect(person.goneOn()).toBe(false);
    await person.own(async () => {
      await Promise.resolve();
      view.set('changed by a navigation');
      return true;
    });
    expect(person.goneOn()).toBe(false);
    await person.own(async () => {
      await Promise.resolve();
      view.set('changed by the person, whose navigation came first');
      return false;
    });
    expect(person.goneOn()).toBe(true);
    await person.own(() => view.set('changed at once'));
    expect(person.goneOn()).toBe(true);
  });

  it.each([
    ['the first action', () => press('a')],
    ['a new start', () => person.start()],
    ['the end of the page', () => TestBed.resetTestingModule()],
  ])('stops listening with %s', (_, end) => {
    const listen = jest.spyOn(document, 'addEventListener');
    person.start();
    const signals = listen.mock.calls.map(
      ([, , options]) => (options as AddEventListenerOptions).signal?.aborted,
    );
    expect(signals).toEqual([false, false, false]);
    const watched = (listen.mock.calls[0]?.[2] as AddEventListenerOptions).signal;
    end();
    expect(watched?.aborted).toBe(true);
  });
});

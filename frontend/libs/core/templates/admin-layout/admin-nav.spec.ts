import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { AdminNav } from './admin-nav';
import { type AdminNavHome, type AdminNavLink } from './admin-nav-types';

@Component({ template: '' })
class Empty {}

const link = (label: string, count?: number, tone: 'info' | 'error' = 'info'): AdminNavLink => ({
  label,
  href: `/${label}`,
  ...(count === undefined ? {} : { badge: { count, tone, text: `${count} ${label}` } }),
});
const home = (id: string, links: AdminNavLink[]): AdminNavHome => ({
  id,
  label: id,
  icon: 'mail',
  slot: 'work',
  links,
});

async function render(navigation: AdminNavHome[], open: string[] = []): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(AdminNav);

  fixture.componentRef.setInput('navigation', navigation);
  fixture.componentRef.setInput('open', new Set(open));
  fixture.componentRef.setInput('place', 'test');
  await settle(fixture);

  return fixture.nativeElement as HTMLElement;
}

describe('AdminNav counts', () => {
  const mail = home('mail', [link('failed', 2, 'error'), link('new', 5)]);

  it('shows a closed home the sum of its entries with the error tone first and every word described', async () => {
    const root = await render([mail]);
    const pill = find(root, 'button .count');

    expect(pill.textContent).toBe('7');
    expect(pill.getAttribute('data-tone')).toBe('error');
    expect(find(root, 'li.home > .sr-only').textContent).toContain('mail, 2 failed, 5 new');
  });

  it('shows an open home the counts of its entries and none of its own', async () => {
    const root = await render([mail], ['mail']);

    expect(
      Array.from(root.querySelectorAll('.entries .count')).map(pill => pill.textContent),
    ).toEqual(['2', '5']);
    expect(root.querySelector('button .count')).toBeNull();
  });

  it('shows no count for an entry without one and reads 99+ beyond ninety-nine', async () => {
    const root = await render([home('mail', [link('quiet'), link('busy', 120)])], ['mail']);

    expect(
      Array.from(root.querySelectorAll('.entries .count')).map(pill => pill.textContent),
    ).toEqual(['99+']);
  });
});

describe('AdminNav names', () => {
  it('starts a longer accessible name with the visible entry label', async () => {
    const entry = {
      label: 'Contact and legal',
      href: '/settings/content',
      accessibleName: 'Contact form and legal pages settings',
    };
    const root = await render([home('settings', [entry])], ['settings']);
    const anchor = find(root, '.entries a');
    expect(anchor.getAttribute('aria-label')).toBe(
      `${find(anchor, '.label').textContent}, ${entry.accessibleName}`,
    );
  });

  it('names an entry by its label alone: no title, and a description only where it has a count', async () => {
    const root = await render([home('mail', [link('quiet'), link('busy', 3)])], ['mail']);
    const [quiet, busy] = Array.from(root.querySelectorAll<HTMLElement>('.entries a'));

    expect(quiet?.querySelector('.label')?.textContent?.trim()).toBe('quiet');
    expect(quiet?.hasAttribute('title')).toBe(false);
    expect(quiet?.hasAttribute('aria-describedby')).toBe(false);
    expect(busy?.hasAttribute('title')).toBe(false);
    expect(busy?.hasAttribute('aria-describedby')).toBe(true);
  });
});

describe('AdminNav flyout on the rail', () => {
  it('shows the entries as they are while it is open: a new entry and a count appear in it', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(AdminNav);
    const root = fixture.nativeElement as HTMLElement;

    fixture.componentRef.setInput('navigation', [home('mail', [link('new')])]);
    fixture.componentRef.setInput('rail', true);
    fixture.componentRef.setInput('place', 'test');
    await settle(fixture);
    find<HTMLButtonElement>(root, 'button.home-head').click();
    await settle(fixture);

    expect(document.body.querySelectorAll('.flyout a')).toHaveLength(1);

    fixture.componentRef.setInput('navigation', [
      home('mail', [link('new', 3), link('failed', 2)]),
    ]);
    await settle(fixture);

    expect(
      Array.from(document.body.querySelectorAll('.flyout a')).map(a => a.textContent?.trim()),
    ).toEqual(['new3', 'failed2']);
  });

  it('closes when the home it shows is removed from the navigation', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(AdminNav);
    const root = fixture.nativeElement as HTMLElement;
    const orphaned = jest.fn();

    fixture.componentInstance.orphaned.subscribe(orphaned);

    fixture.componentRef.setInput('navigation', [
      home('mail', [link('new')]),
      home('web', [link('a')]),
    ]);
    fixture.componentRef.setInput('rail', true);
    fixture.componentRef.setInput('place', 'test');
    await settle(fixture);
    find<HTMLButtonElement>(root, 'button.home-head').click();
    await settle(fixture);

    expect(document.body.querySelectorAll('.flyout a')).toHaveLength(1);
    expect(document.activeElement).toBe(find(document.body, '.flyout a'));

    fixture.componentRef.setInput('navigation', [home('web', [link('a')])]);
    await settle(fixture);

    expect(document.body.querySelector('.flyout')).toBeNull();
    // the focused link went with the home: the layout is told to give the focus a new place
    expect(orphaned).toHaveBeenCalledTimes(1);
  });

  it('updates the tip of the rail when a count arrives and drops it when its home goes', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(AdminNav);
    const root = fixture.nativeElement as HTMLElement;

    fixture.componentRef.setInput('navigation', [home('mail', [link('new')])]);
    fixture.componentRef.setInput('rail', true);
    fixture.componentRef.setInput('place', 'test');
    await settle(fixture);
    find<HTMLButtonElement>(root, 'button.home-head').dispatchEvent(new Event('mouseenter'));
    await settle(fixture);

    expect(document.body.querySelector('.tip')?.textContent?.trim()).toBe('mail');

    fixture.componentRef.setInput('navigation', [home('mail', [link('new', 3)])]);
    await settle(fixture);

    expect(document.body.querySelector('.tip')?.textContent?.trim()).toBe('mail · 3 new');

    fixture.componentRef.setInput('navigation', []);
    await settle(fixture);

    expect(document.body.querySelector('.tip')).toBeNull();
  });

  it('hands the focus back to its home when an entry that is not the current page is chosen by keyboard', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(AdminNav);
    const root = fixture.nativeElement as HTMLElement;

    fixture.componentRef.setInput('navigation', [home('mail', [link('new'), link('lists')])]);
    fixture.componentRef.setInput('rail', true);
    fixture.componentRef.setInput('place', 'test');
    await settle(fixture);
    const trigger = find<HTMLButtonElement>(root, 'button.home-head');

    trigger.click();
    await settle(fixture);
    const second = document.body.querySelectorAll<HTMLElement>('.flyout a')[1];

    second?.focus();
    second?.click();
    await settle(fixture);

    expect(document.body.querySelector('.flyout')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes an open flyout when its home is no longer shown after a resize', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(AdminNav);
    const root = fixture.nativeElement as HTMLElement;

    fixture.componentRef.setInput('navigation', [home('mail', [link('new')])]);
    fixture.componentRef.setInput('rail', true);
    fixture.componentRef.setInput('place', 'test');
    await settle(fixture);
    const trigger = find<HTMLButtonElement>(root, 'button.home-head');

    trigger.click();
    await settle(fixture);
    const shown = jest
      .spyOn(trigger, 'getClientRects')
      .mockReturnValue([{}] as unknown as DOMRectList);

    window.dispatchEvent(new Event('resize'));
    await settle(fixture);
    expect(document.body.querySelector('.flyout')).not.toBeNull();

    shown.mockReturnValue([] as unknown as DOMRectList);
    window.dispatchEvent(new Event('resize'));
    await settle(fixture);
    shown.mockRestore();
    expect(document.body.querySelector('.flyout')).toBeNull();
  });

  it('hands the focus back to its home when the rail turns into the full sidebar, never to the body', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(AdminNav);
    const root = fixture.nativeElement as HTMLElement;

    fixture.componentRef.setInput('navigation', [home('mail', [link('new')])]);
    fixture.componentRef.setInput('rail', true);
    fixture.componentRef.setInput('place', 'test');
    await settle(fixture);
    const trigger = find<HTMLButtonElement>(root, 'button.home-head');
    const shown = jest
      .spyOn(trigger, 'getClientRects')
      .mockReturnValue([{}] as unknown as DOMRectList);

    trigger.click();
    await settle(fixture);
    expect(document.activeElement).toBe(find(document.body, '.flyout a'));

    fixture.componentRef.setInput('rail', false);
    await settle(fixture);
    shown.mockRestore();

    expect(document.body.querySelector('.flyout')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('tells the layout when the focus was in a flyout whose home is no longer shown', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(AdminNav);
    const root = fixture.nativeElement as HTMLElement;
    const orphaned = jest.fn();

    fixture.componentInstance.orphaned.subscribe(orphaned);
    fixture.componentRef.setInput('navigation', [home('mail', [link('new')])]);
    fixture.componentRef.setInput('rail', true);
    fixture.componentRef.setInput('place', 'test');
    await settle(fixture);
    find<HTMLButtonElement>(root, 'button.home-head').click();
    await settle(fixture);
    window.dispatchEvent(new Event('resize'));
    await settle(fixture);

    expect(document.body.querySelector('.flyout')).toBeNull();
    expect(orphaned).toHaveBeenCalledTimes(1);
  });
});

describe('AdminNav disclosure', () => {
  it('names the list a button controls only while the list exists', async () => {
    const closed = await render([home('mail', [link('new')])]);
    const button = find(closed, 'button.home-head');

    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.hasAttribute('aria-controls')).toBe(false);
    expect(closed.querySelector('ul.entries')).toBeNull();

    TestBed.resetTestingModule();
    const open = await render([home('mail', [link('new')])], ['mail']);
    const opened = find(open, 'button.home-head');

    expect(opened.getAttribute('aria-expanded')).toBe('true');
    expect(opened.getAttribute('aria-controls')).toBe(find(open, 'ul.entries').id);
  });

  it('closes when the focus leaves the flyout for somewhere else than its button', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideRouter([{ path: '**', component: Empty }])],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(AdminNav);
    const root = fixture.nativeElement as HTMLElement;
    const elsewhere = document.createElement('button');

    document.body.append(elsewhere);
    fixture.componentRef.setInput('navigation', [home('mail', [link('new')])]);
    fixture.componentRef.setInput('rail', true);
    fixture.componentRef.setInput('place', 'test');
    await settle(fixture);
    find<HTMLButtonElement>(root, 'button.home-head').click();
    await settle(fixture);

    // to the button that opened it: it stays
    find(document.body, '.flyout').dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: find(root, 'button.home-head') }),
    );
    await settle(fixture);
    expect(document.body.querySelector('.flyout')).not.toBeNull();

    find(document.body, '.flyout').dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: elsewhere }),
    );
    await settle(fixture);
    elsewhere.remove();
    expect(document.body.querySelector('.flyout')).toBeNull();
  });
});

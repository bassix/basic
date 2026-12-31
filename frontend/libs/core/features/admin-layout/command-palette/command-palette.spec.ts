import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { PaletteApi } from '@basic/api';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { of, throwError } from 'rxjs';

import { polyfillDialog } from '../../../testing/dialog';
import { STARTER_ADMIN_MODULES } from '../admin-modules';

import { CommandPalette } from './command-palette';
import {
  answers,
  fieldsFor,
  move,
  type Option,
  parts,
  providers,
  type Reply,
  remember,
} from './palette-data';

beforeAll(polyfillDialog);

it('resolves every descriptor search, action and field label in every admin language', () => {
  const keys = STARTER_ADMIN_MODULES.flatMap(home => [
    ...(home.search ?? []).map(entry => entry.group),
    ...(home.actions ?? []).map(entry => entry.label),
    ...fieldsFor(home, STARTER_ADMIN_MODULES).flatMap(entry => entry.labels),
  ]);
  for (const language of ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl']) {
    const read = (name: string): Record<string, unknown> =>
      JSON.parse(
        readFileSync(join(__dirname, '../../../i18n', language, name + '.json'), 'utf8'),
      ) as Record<string, unknown>;
    const catalog = { ...read('core'), admin: read('admin'), mail: read('mail') };
    const plurals = new Intl.PluralRules(language);
    const labels = [1, 2, 5].map(count => 'palette.languages.' + plurals.select(count));
    const missing = [...keys, ...labels].filter(key => {
      const label = key
        .split('.')
        .reduce<unknown>(
          (object, part) =>
            typeof object === 'object' && object !== null ? Reflect.get(object, part) : undefined,
          catalog,
        );
      return typeof label !== 'string' || !label.trim();
    });
    expect({ language, missing }).toEqual({ language, missing: [] });
  }
});
it.each([
  ['sender account', '/email/settings#mail-account'],
  ['smtp', '/email/settings#mail-smtp'],
  ['signature', '/email/settings#mail-signature'],
  ['imap', '/email/settings#mail-imap'],
  ['sending limit', '/email/settings#mail-limit'],
  ['sent mails per hour', '/email/settings#mail-limit'],
])('finds "%s" and opens its section of the E-mail settings', (term, target) => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: PaletteApi, useValue: { search: () => of([]) } },
      provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
    ],
  });
  const read = (name: string): Record<string, unknown> =>
    JSON.parse(readFileSync(join(__dirname, '../../../i18n/en', name + '.json'), 'utf8')) as Record<
      string,
      unknown
    >;
  TestBed.inject(TranslocoService).setTranslation(
    { ...read('core'), admin: read('admin'), mail: read('mail') },
    'en',
  );
  const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(CommandPalette);
  fixture.componentRef.setInput('session', { me: () => ({}), can: () => true });
  fixture.componentRef.setInput('navigation', [
    { id: 'mail', label: 'E-mail', links: [{ label: 'Settings', href: '/email/settings' }] },
    {
      id: 'settings',
      label: 'Settings',
      links: [{ label: 'Form protection', href: '/settings/form-protection' }],
    },
  ]);
  fixture.componentRef.setInput('descriptors', STARTER_ADMIN_MODULES);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  root.querySelector('button')?.click();
  const input = root.querySelector('input');
  if (!input) throw new Error('Missing input');
  input.value = term;
  input.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  root.querySelector<HTMLElement>('[role=option]')?.click();
  expect(navigate).toHaveBeenCalledWith(target);
});
it('matches accents and highlights repeated original graphemes without inserting markup', () => {
  expect(parts('Été <été>', 'ete')).toEqual([
    { text: 'Été', match: true },
    { text: ' <', match: false },
    { text: 'été', match: true },
    { text: '>', match: false },
  ]);
});
it('keeps five distinct routes in last-opened order', () => {
  let items: Option[] = [];
  for (const route of ['a', 'b', 'c', 'd', 'e', 'f', 'c'])
    items = remember(items, { title: route, route, kind: 'admin', meta: '' });
  expect(items.map(i => i.route)).toEqual(['c', 'f', 'e', 'd', 'b']);
  expect(move('ArrowDown', 4, 5)).toBe(0);
  expect(move('ArrowUp', 0, 5)).toBe(4);
});
it('remembers distinct staff members who share the directory URL', () => {
  const first = { kind: 'users', route: '/users', title: 'Sam', meta: 'first@example.org' };
  const second = { ...first, meta: 'second@example.org' };
  expect(remember([first, second], second)).toEqual([second, first]);
});
it('only queries visible list entries, debounces, cancels and isolates failures', () => {
  const sources = providers(
    [
      {
        id: 'contact',
        label: 'Contact',
        slot: 'work',
        icon: 'badge',
        links: [{ label: 'Settings', href: '/contact/settings' }],
      },
      {
        id: 'content',
        label: 'Content',
        slot: 'work',
        icon: 'edit_note',
        links: [
          { label: 'Pages', href: '/content/pages' },
          { label: 'Posts', href: '/content/posts' },
        ],
      },
    ],
    STARTER_ADMIN_MODULES,
  );
  expect(sources.map(s => s.provider)).toEqual(['pages', 'posts']);
  jest.useFakeTimers();
  try {
    const read = jest.fn((provider: string) =>
      provider === 'posts' ? throwError(() => new Error()) : of([]),
    );
    const replies: Reply[] = [];
    const sub = answers(sources, 'old', read).subscribe();
    jest.advanceTimersByTime(149);
    sub.unsubscribe();
    expect(read).not.toHaveBeenCalled();
    answers(sources, 'new', read).subscribe(reply => replies.push(reply));
    jest.advanceTimersByTime(150);
    expect(replies).toEqual([
      { provider: 'pages' },
      { provider: 'posts' },
      { provider: 'pages', hits: [] },
      { provider: 'posts', failed: true },
    ]);
  } finally {
    jest.useRealTimers();
  }
});
it.each([
  { model: 'v3', headings: ['Pages and posts'], counts: [5] },
  { model: 'v4', headings: ['Pages', 'Posts'], counts: [5, 5] },
])('groups content results for $model', ({ model, headings, counts }) => {
  const search = (provider: string) =>
    of(
      Array.from({ length: 5 }, (_, id) => ({
        title: 'Journal ' + id,
        kind: provider === 'pages' ? 'page' : 'post',
        meta: 'draft:1',
        route: '/content/' + provider + '/' + id,
      })),
    );
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: PaletteApi, useValue: { search } },
      provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
    ],
  });
  const texts = TestBed.inject(TranslocoService);
  for (const file of ['core', 'admin']) {
    const catalog = JSON.parse(
      readFileSync(join(__dirname, '../../../i18n/en', file + '.json'), 'utf8'),
    ) as Record<string, unknown>;
    texts.setTranslation(file === 'admin' ? { admin: catalog } : catalog, 'en');
  }
  const fixture = TestBed.createComponent(CommandPalette);
  fixture.componentRef.setInput('session', {
    me: () => ({ contentModel: model }),
    can: () => false,
  });
  fixture.componentRef.setInput('navigation', [
    {
      id: 'content',
      label: 'Content',
      links: [
        { label: 'Pages', href: '/content/pages' },
        { label: 'Posts', href: '/content/posts' },
      ],
    },
  ]);
  fixture.componentRef.setInput('descriptors', STARTER_ADMIN_MODULES);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  root.querySelector('button')?.click();
  const input = root.querySelector('input');
  if (!input) throw new Error('Missing input');
  jest.useFakeTimers();
  try {
    input.value = 'Journal';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    jest.advanceTimersByTime(150);
    fixture.detectChanges();
    const groups = Array.from(root.querySelectorAll('[role=group]')).filter(group =>
      group.textContent.includes('Journal'),
    );
    expect(groups.map(group => group.querySelector('h3')?.textContent)).toEqual(headings);
    expect(groups.map(group => group.querySelectorAll('[role=option]').length)).toEqual(counts);
  } finally {
    jest.useRealTimers();
  }
});

it('shows immediate navigation and only offers full-text search for permitted contact requests', () => {
  const search = jest.fn(() => of([]));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: PaletteApi, useValue: { search } },
      provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
    ],
  });
  const texts = TestBed.inject(TranslocoService);
  const catalog = JSON.parse(
    readFileSync(join(__dirname, '../../../i18n/en/core.json'), 'utf8'),
  ) as Record<string, unknown>;
  texts.setTranslation(catalog, 'en');
  const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(CommandPalette);
  fixture.componentRef.setInput('navigation', [
    {
      id: 'contact',
      label: 'Contact',
      active: true,
      links: [{ label: 'Contact requests', current: true, href: '/contact/requests' }],
    },
  ]);
  fixture.componentRef.setInput('descriptors', STARTER_ADMIN_MODULES);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  root.querySelector('button')?.click();
  const input = root.querySelector('input');
  if (!input) throw new Error('Missing input');
  jest.useFakeTimers();
  try {
    const type = (q: string): void => {
      input.value = q;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    type('cont');
    expect(root.querySelector('[role=option]')?.textContent).toContain(
      'Contact › Contact requests',
    );
    expect(root.querySelector('[role=status]')?.textContent).toContain('Searching…');
    expect(root.querySelector('[role=listbox]')?.textContent).not.toContain('Searching…');
    for (const group of root.querySelectorAll('[role=group]')) {
      expect(group.querySelector('[role=option]')).not.toBeNull();
    }
    type('absent & private');
    jest.advanceTimersByTime(150);
    fixture.detectChanges();
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('contact', 'absent & private');
    expect(root.querySelector('.empty')?.textContent).toContain(
      'Search the full text of contact requests',
    );
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(navigate).toHaveBeenCalledWith('/contact/requests?search=absent%20%26%20private');
    fixture.componentRef.setInput('navigation', []);
    fixture.detectChanges();
    root.querySelector('button')?.click();
    type('absent');
    expect(root.querySelector('.empty')?.textContent).not.toContain('contact requests');
    expect(root.querySelector('.empty button')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

it('leaves the public page in place when the embedded palette has an active option', () => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
    ],
  });
  const catalog = JSON.parse(
    readFileSync(join(__dirname, '../../../i18n/en/core.json'), 'utf8'),
  ) as Record<string, unknown>;
  TestBed.inject(TranslocoService).setTranslation(catalog, 'en');
  const fixture = TestBed.createComponent(CommandPalette);
  fixture.componentRef.setInput('embedded', true);
  fixture.componentRef.setInput('navigation', [
    { id: 'users', label: 'Users', links: [], link: { label: 'Users', href: '/users' } },
  ]);
  const root = fixture.nativeElement as HTMLElement;
  const scroll = jest.fn();
  const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scroll,
  });
  try {
    fixture.detectChanges();
    expect(root.querySelector('dialog')?.open).toBe(true);
    expect(root.querySelector('[role=option][aria-selected=true]')?.textContent).toContain('Users');
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    if (previous) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', previous);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
});

it('closes on the first Escape with a query and restores the trigger', () => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTransloco({ config: { availableLangs: ['de'], defaultLang: 'de' } }),
    ],
  });
  const texts = TestBed.inject(TranslocoService);
  texts.setTranslation(
    {
      palette: {
        recent: 'Zuletzt geöffnet',
        actions: 'Aktionen',
        search: 'Suchen',
        shortcut: 'Strg K',
        page: 'Seite',
        admin: 'Verwaltung',
        count: 'Treffer',
        one: '1 Ergebnis',
        keys: 'Tasten',
        cancel: 'Abbrechen',
        settings: 'Einstellungen',
      },
    },
    'de',
  );
  const fixture = TestBed.createComponent(CommandPalette);
  fixture.componentRef.setInput('navigation', [
    {
      id: 'users',
      label: 'Users',
      slot: 'foot',
      icon: 'group',
      links: [],
      link: { label: 'Users', href: '/users' },
    },
  ]);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const trigger = root.querySelector('button');
  expect(trigger?.textContent).toContain('Strg K');
  const autofill = new KeyboardEvent('keydown', { ctrlKey: true });
  Object.defineProperty(autofill, 'key', { value: undefined });
  root.ownerDocument.dispatchEvent(autofill);
  expect(root.querySelector('dialog')?.open).toBe(false);
  trigger?.click();
  const input = root.querySelector('input');
  if (!input) throw new Error('Missing combobox');
  input.value = 'user';
  input.dispatchEvent(new Event('input'));
  fixture.detectChanges();
  expect(root.ownerDocument.activeElement).toBe(input);
  expect(input.getAttribute('aria-activedescendant')).toBe(root.querySelector('[role=option]')?.id);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  fixture.detectChanges();
  expect(root.querySelector('dialog')?.open).toBe(false);
  expect(input.value).toBe('');
  expect(root.ownerDocument.activeElement).toBe(trigger);
});

it('opens New post from Ctrl K on v4 and drops the action when Posts is hidden', () => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
    ],
  });
  const texts = TestBed.inject(TranslocoService);
  const admin = JSON.parse(
    readFileSync(join(__dirname, '../../../i18n/en/admin.json'), 'utf8'),
  ) as Record<string, unknown>;
  const core = JSON.parse(
    readFileSync(join(__dirname, '../../../i18n/en/core.json'), 'utf8'),
  ) as Record<string, unknown>;
  texts.setTranslation({ ...core, admin }, 'en');
  const navigate = jest.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(CommandPalette);
  fixture.componentRef.setInput('session', { me: () => ({ contentModel: 'v4' }), can: () => true });
  fixture.componentRef.setInput('descriptors', STARTER_ADMIN_MODULES);
  const posts = { label: 'Posts', href: '/content/posts' };
  const show = (visible: boolean) => {
    fixture.componentRef.setInput('navigation', [
      { id: 'content', label: 'Content', links: visible ? [posts] : [] },
    ]);
    fixture.detectChanges();
  };
  show(true);
  const root = fixture.nativeElement as HTMLElement;
  root.querySelector('button')?.click();
  fixture.detectChanges();
  const actions = () =>
    [...root.querySelectorAll<HTMLButtonElement>('[role=option]')].filter(button =>
      button.textContent.includes('New post'),
    );
  expect(actions()).toHaveLength(1);
  actions()[0]?.click();
  expect(navigate).toHaveBeenCalledWith('/content/posts?create=post');
  show(false);
  root.querySelector('button')?.click();
  fixture.detectChanges();
  expect(actions()).toHaveLength(0);
  expect(root.querySelector('[role=listbox]')?.textContent).not.toContain('Posts');
});

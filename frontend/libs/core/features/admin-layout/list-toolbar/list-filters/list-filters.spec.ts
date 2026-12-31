import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { FormFieldWrapper, Select } from '@basic/components';
import { TranslocoService } from '@jsverse/transloco';

import admin from '../../../../i18n/en/admin.json';
import { polyfillDialog } from '../../../../testing/dialog';
import { find } from '../../../../testing/dom';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { ListFilters } from './list-filters';

@Component({
  imports: [FormFieldWrapper, ListFilters, Select],
  template: `<bx-list-filters [folds]="folds()" [count]="count()" (cleared)="cleared.set(true)">
    <input id="search" filter-search />
    <button id="refresh" type="button" filter-tools>Refresh</button>
    <bx-form-field label="Status"
      ><bx-select [(value)]="status" [options]="options"
    /></bx-form-field>
    <bx-form-field label="Sort by" filter-sort><bx-select value="" [options]="options" /></bx-form-field>
  </bx-list-filters>`,
})
class List {
  protected readonly folds = signal(false);
  public readonly count = signal(0);
  public readonly cleared = signal(false);
  public readonly status = signal('');
  protected readonly options = [
    { value: '', label: 'All' },
    { value: 'draft', label: 'Draft' },
  ];
  public fold(): void {
    this.folds.set(true);
  }
}

/** Pretends a window below or above `md`; returns a function that changes the width. */
function pretendPhone(phone = true): (phone: boolean) => void {
  let matches = phone;
  const listeners = new Set<() => void>();
  document.documentElement.style.setProperty('--bx-breakpoint-md', '48rem');
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (media: string) => ({
      media,
      get matches() {
        return media === '(width < 48rem)' && matches;
      },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }),
  });

  return next => {
    matches = next;
    for (const listener of listeners) listener();
  };
}

function leavePhone(): void {
  document.documentElement.style.removeProperty('--bx-breakpoint-md');
  Reflect.deleteProperty(window, 'matchMedia');
}

beforeAll(polyfillDialog);
afterEach(leavePhone);

async function render(folds = false): Promise<ComponentFixture<List>> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(List);
  if (folds) fixture.componentInstance.fold();
  await settle(fixture);
  return fixture;
}
const root = (fixture: ComponentFixture<List>): HTMLElement => fixture.nativeElement as HTMLElement;
const opener = (fixture: ComponentFixture<List>): HTMLButtonElement =>
  find<HTMLButtonElement>(root(fixture), '.opener button');
const text = (element: Element): string => element.textContent?.trim() ?? '';

describe('ListFilters', () => {
  it('keeps every field in the bar from md up, without a dialog', async () => {
    pretendPhone(false);
    const fixture = await render();

    expect(root(fixture).querySelector('dialog')).toBeNull();
    expect(
      Array.from(root(fixture).querySelectorAll('.fields label, .tools label'), text).sort(),
    ).toEqual(['Sort by', 'Status']);
  });

  it('shows the search and one button with the number of active filters on a phone; the fields wait in the dialog', async () => {
    pretendPhone();
    const fixture = await render();

    expect(root(fixture).querySelectorAll('.search #search')).toHaveLength(1);
    expect(root(fixture).querySelectorAll('.tools #refresh')).toHaveLength(1);
    expect(text(opener(fixture))).toBe('Filters');
    fixture.componentInstance.count.set(2);
    await settle(fixture);
    expect(text(opener(fixture))).toBe('Filters (2)');
    const dialog = find<HTMLDialogElement>(root(fixture), 'dialog');
    expect(dialog.open).toBe(false);
    expect(root(fixture).querySelectorAll('bx-form-field')).toHaveLength(2);
    expect(dialog.querySelectorAll('bx-form-field')).toHaveLength(2);
    opener(fixture).click();
    await settle(fixture);
    expect(dialog.open).toBe(true);
    expect(text(find(dialog, 'h2'))).toBe('Filters');
  });

  it.each(['button', 'cross', 'Escape'])(
    'keeps the choice when the dialog closes by %s',
    async way => {
      pretendPhone();
      const fixture = await render();
      opener(fixture).click();
      await settle(fixture);
      const dialog = find<HTMLDialogElement>(root(fixture), 'dialog');
      const select = find<HTMLSelectElement>(dialog, 'select');
      select.value = 'draft';
      select.dispatchEvent(new Event('change'));

      if (way === 'Escape') dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      else if (way === 'cross') find(dialog, 'header button').click();
      else
        Array.from(dialog.querySelectorAll<HTMLButtonElement>('footer button'))
          .find(button => text(button) === 'Show results')
          ?.click();
      await settle(fixture);
      expect(dialog.open).toBe(false);
      expect(fixture.componentInstance.status()).toBe('draft');
    },
  );

  it('offers "Clear filters" in the dialog only while a filter is set', async () => {
    pretendPhone();
    const fixture = await render();
    const footer = (): string[] =>
      Array.from(root(fixture).querySelectorAll('dialog footer button'), text);

    expect(footer()).toEqual(['Show results']);
    fixture.componentInstance.count.set(1);
    await settle(fixture);
    expect(footer()).toEqual(['Clear filters', 'Show results']);
    find(root(fixture), 'dialog footer button').click();
    expect(fixture.componentInstance.cleared()).toBe(true);
  });

  it('puts the same fields back into the bar when the window gets wider, with their values', async () => {
    const resize = pretendPhone();
    const fixture = await render();
    opener(fixture).click();
    fixture.componentInstance.status.set('draft');
    await settle(fixture);
    const field = find(root(fixture), 'dialog bx-select');

    resize(false);
    await settle(fixture);
    expect(root(fixture).querySelector('dialog')).toBeNull();
    expect(find(root(fixture), '.fields bx-select')).toBe(field);
    expect(find<HTMLSelectElement>(field, 'select').value).toBe('draft');
    resize(true);
    await settle(fixture);
    expect(find<HTMLDialogElement>(root(fixture), 'dialog').open).toBe(false);
  });

  it('folds the fields of a list with a wide table under the button from md up', async () => {
    pretendPhone(false);
    const fixture = await render(true);

    expect(opener(fixture).getAttribute('aria-expanded')).toBe('false');
    expect(find(root(fixture), '.fields').classList).not.toContain('unfolded');
    opener(fixture).click();
    await settle(fixture);
    expect(opener(fixture).getAttribute('aria-expanded')).toBe('true');
    expect(find(root(fixture), '.fields').classList).toContain('unfolded');
    expect(root(fixture).querySelector('dialog')).toBeNull();
  });
});

describe('every admin list with more than one filter', () => {
  const libs = join(__dirname, '../../../..');
  const templates = readdirSync(libs, { recursive: true, encoding: 'utf8' })
    // the style guide shows the bar itself, with no list below it
    .filter(
      file =>
        file.endsWith('.html') &&
        !file.includes('/public/') &&
        !file.endsWith('styleguide-actions.html'),
    )
    .map(file => join(libs, file));
  /** The fields of each `bx-action-bar`: what a person sets there, without the search. */
  const bars = templates.flatMap(file =>
    Array.from(
      readFileSync(file, 'utf8').matchAll(/<bx-action-bar[\s>][\s\S]*?<\/bx-action-bar>/g),
      ([bar]) => {
        const outside = bar.replace(/<bx-list-filters[\s>][\s\S]*?<\/bx-list-filters>/g, '');
        const fields = (html: string): number =>
          Array.from(html.matchAll(/<bx-(?:select|date-field|checkbox)[\s>]/g)).length;
        return { file: relative(libs, file), outside: fields(outside), all: fields(bar) };
      },
    ),
  );

  it('uses the shared filters, so no list shows its fields below each other on a phone', () => {
    expect(bars.filter(bar => bar.outside > 1)).toEqual([]);
    expect(
      bars
        .filter(bar => bar.all > 1 && bar.outside === 0)
        .map(bar => bar.file)
        .sort(),
    ).toEqual([
      'contexts/accounts/admin/users/users.html',
      'contexts/comments/admin/admin-comments/admin-comments.html',
      'contexts/contact/admin/admin-contact-inbox/admin-contact-inbox.html',
      'contexts/content/admin/content/content.html',
      'contexts/customers/admin/customer-list/customer-list.html',
      'contexts/customers/admin/person-list/person-list.html',
      'contexts/customers/admin/registration-list/registration-list.html',
      'contexts/email/admin/outbox.html',
      'contexts/media/admin/media/media-browser.html',
      'contexts/newsletter/admin/campaign-recipients/campaign-recipients.html',
      'contexts/newsletter/admin/newsletter-subscribers.html',
      'features/admin-layout/editorial-list/editorial-list.html',
      'pages-default/styleguide/build-outs/build-out-services-demo/build-out-services-demo.html',
    ]);
  });

  it('shows what is set as chips above the rows', () => {
    const without = templates.filter(file => {
      const html = readFileSync(file, 'utf8');
      return html.includes('<bx-list-filters') && !html.includes('<bx-active-filters');
    });
    expect(without.map(file => relative(libs, file))).toEqual([]);
  });
});

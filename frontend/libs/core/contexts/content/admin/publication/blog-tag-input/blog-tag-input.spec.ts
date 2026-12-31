import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type AdminBlogTerm } from '@basic/contexts/blog/api';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';

import { BlogTagInput } from './blog-tag-input';

function tag(id: string, name: string): AdminBlogTerm {
  return {
    id,
    kind: 'tag',
    parentId: null,
    sortOrder: 0,
    depth: 0,
    translations: [{ locale: 'en', name, slug: name.toLowerCase() }],
    postCount: 0,
    childCount: 0,
    paths: {},
    missingAncestors: {},
  };
}

@Component({
  imports: [BlogTagInput],
  template: `<bx-blog-tag-input
    [terms]="terms"
    locale="en"
    [disabled]="disabled()"
    [loading]="loading()"
    [failed]="failed()"
    (retry)="retried.set(true)"
    [(selected)]="selected"
    [(created)]="created"
  />`,
})
class Host {
  public terms = [tag('a', 'Angular'), tag('s', 'Symfony'), tag('x', 'Angular CLI')];
  public readonly selected = signal<readonly string[]>([]);
  public readonly created = signal<readonly string[]>([]);
  public readonly disabled = signal(false);
  public readonly loading = signal(false);
  public readonly failed = signal(false);
  public readonly retried = signal(false);
}

async function setup(): Promise<{
  host: Host;
  root: HTMLElement;
  field: HTMLInputElement;
  type: (text: string, key?: string) => Promise<void>;
  press: (key: string) => Promise<void>;
  chips: () => string[];
  update: () => Promise<void>;
}> {
  TestBed.configureTestingModule({
    imports: [Host],
    providers: [
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).follow('en');
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const field = root.querySelector('input');
  if (field === null) throw new Error('Missing field');
  const press = async (key: string): Promise<void> => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await fixture.whenStable();
  };

  return {
    host: fixture.componentInstance,
    root,
    field,
    press,
    update: () => fixture.whenStable(),
    type: async (text, key) => {
      field.value = text;
      field.dispatchEvent(new Event('input'));
      await fixture.whenStable();
      if (key !== undefined) await press(key);
    },
    chips: () => [...root.querySelectorAll('bx-chip')].map(chip => chip.textContent?.trim() ?? ''),
  };
}

describe('BlogTagInput', () => {
  afterEach(() => jest.useRealTimers());

  it('marks a retained trashed tag and protects it from empty-field Backspace while allowing explicit removal', async () => {
    const { host, root, press, update } = await setup();
    host.terms = [{ ...tag('archived', 'Archived'), trashed: true }];
    host.selected.set(['archived']);
    await update();
    expect(root.textContent).toContain('Archived — In the trash');
    await press('Backspace');
    expect(host.selected()).toEqual(['archived']);
    const remove = root.querySelector<HTMLButtonElement>('bx-chip button');
    if (remove === null) throw new Error('Missing explicit remove action');
    remove.click();
    await update();
    expect(host.selected()).toEqual([]);
  });

  it('moves from the empty field through the chip list with arrow keys and back to the field', async () => {
    const { field, root, type, press } = await setup();
    await type('One', 'Enter');
    await type('Two', 'Enter');
    await press('ArrowLeft');
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.chips button')];
    expect(root.ownerDocument.activeElement).toBe(buttons[1]);
    buttons[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(root.ownerDocument.activeElement).toBe(buttons[0]);
    buttons[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    buttons[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(root.ownerDocument.activeElement).toBe(field);
  });
  it('suggests existing tags while typing and adds the highlighted one with Enter', async () => {
    const { host, root, press, type } = await setup();

    await type('ang');
    expect(
      [...root.querySelectorAll('.option-name')].map(item => item.textContent?.trim()),
    ).toEqual(['Angular', 'Angular CLI']);
    expect(root.querySelector('.create')?.textContent).toContain('Create "ang"');
    await press('ArrowDown');
    await press('Enter');
    expect(host.selected()).toEqual(['a']);
    expect(host.created()).toEqual([]);
  });

  it('reuses an existing tag of the same name and makes a new chip only for an unknown one', async () => {
    const { host, type, chips } = await setup();

    await type('symfony', 'Enter');
    await type('Fresh  idea', ',');
    await type('fresh IDEA', 'Enter');
    expect(host.selected()).toEqual(['s']);
    expect(host.created()).toEqual(['Fresh idea']);
    expect(chips().map(label => label.replace(/\s+/g, ' '))).toEqual([
      'Symfony',
      'Fresh idea (new)',
    ]);
  });

  it('removes the last chip only on a fresh Backspace press in the empty field', async () => {
    const { host, field, type } = await setup();

    await type('One', 'Enter');
    await type('symfony', 'Enter');
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Backspace', repeat: true, bubbles: true }),
    );
    expect(host.created()).toEqual(['One']);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    expect(host.selected()).toEqual(['s']);
    expect(host.created()).toEqual([]);
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    expect(host.selected()).toEqual([]);
  });

  it('refuses a name with unsupported characters or too long and keeps the text to correct it', async () => {
    const { host, root, field, type } = await setup();

    await type('<b>', 'Enter');
    expect(host.created()).toEqual([]);
    expect(field.value).toBe('<b>');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Use letters');
    expect(root.querySelector('.character-list')?.textContent).toBe(". _ - & + # / '");
    await type('a'.repeat(101), 'Enter');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('at most 100');
    expect(root.querySelector('.character-list')).toBeNull();
    await type('Valid', 'Enter');
    expect(field.getAttribute('aria-invalid')).toBeNull();
  });

  it('stops at 100 tags together and takes no input when disabled', async () => {
    const { host, root, field, type, update } = await setup();

    host.created.set(Array.from({ length: 100 }, (_, index) => `tag ${index}`));
    await type('one more', 'Enter');
    expect(host.created()).toHaveLength(100);
    expect(root.querySelector('input')?.disabled).toBe(true);
    expect(root.querySelector('.hint')?.textContent).toContain('100 of 100 tags. Remove one');
    root.querySelector<HTMLButtonElement>('bx-chip button')?.click();
    await update();
    expect(host.created()).toHaveLength(99);
    expect(root.ownerDocument.activeElement).toBe(field);
    host.created.set([]);
    host.disabled.set(true);
    await type('x', 'Enter');
    expect(host.created()).toEqual([]);
  });

  it('clears the native field in the committing event, even when typing without a render between keys', async () => {
    const { host, field } = await setup();
    for (const letter of ['a', 'b']) {
      field.value += letter;
      field.dispatchEvent(new Event('input'));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(field.value).toBe('');
    }
    expect(host.created()).toEqual(['a', 'b']);
  });

  it('splits a paste at commas, tabs and newlines, skips duplicates and retains the invalid remainder', async () => {
    const { host, field, root, update } = await setup();
    const paste = (text: string): void => {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
      field.dispatchEvent(event);
    };
    paste('Alpha, Beta\talpha\nGamma');
    expect(host.created()).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(field.value).toBe('');
    paste('Delta, <bad>, Later');
    await update();
    expect(host.created()).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta']);
    expect(field.value).toBe(' <bad>, Later');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Use letters');
  });

  it('retains the part beyond the tag limit and bounds the field at 1000 characters', async () => {
    const { host, field, type, update } = await setup();
    host.created.set(Array.from({ length: 99 }, (_, i) => `tag ${i}`));
    await update();
    await type('Last, Overflow, Later');
    expect(host.created()).toHaveLength(100);
    expect(field.value).toBe(' Overflow, Later');
    host.created.set([]);
    await update();
    await type('x'.repeat(1001));
    expect(field.value).toHaveLength(1000);
    expect(field.maxLength).toBe(1000);
  });

  it('marks similar suggestions without choosing them and replaces a new chip only through Use', async () => {
    const { host, root, field, type, update } = await setup();
    host.terms = [{ ...tag('cpp', 'C++'), postCount: 12 }];
    await type('C#');
    expect(root.querySelector('.option-name')?.textContent).toContain('C++');
    expect(root.querySelector('.muted')?.textContent?.trim()).toBe('· similar');
    await type('C#', 'Enter');
    expect(host.selected()).toEqual([]);
    expect(host.created()).toEqual(['C#']);
    expect(root.textContent).toContain('It becomes a separate tag.');
    const use = [...root.querySelectorAll('button')].find(button =>
      button.textContent?.includes('Use "C++"'),
    );
    if (use === undefined) throw new Error('Missing Use button');
    use.click();
    await update();
    expect(host.selected()).toEqual(['cpp']);
    expect(host.created()).toEqual([]);
    expect(root.ownerDocument.activeElement).toBe(field);
    expect(root.textContent).not.toContain('It becomes a separate tag.');
  });

  it('anchors the overlay to the input and exposes the remaining matches outside the option list', async () => {
    const { host, field, root, update } = await setup();
    host.terms = Array.from({ length: 10 }, (_, i) => tag(`${i}`, `Tag ${i}`));
    field.dispatchEvent(new FocusEvent('focus'));
    await update();
    expect(root.querySelector('[role="listbox"]')?.parentElement?.className).toBe('anchor');
    expect(root.querySelectorAll('[role="option"]')).toHaveLength(8);
    expect(root.querySelector('.more')?.getAttribute('role')).toBe('none');
    expect(
      root.querySelectorAll('[role="listbox"] > :not([role="option"]):not([role="none"])').length,
    ).toBe(0);
    expect(root.querySelector('.more')?.textContent).toContain('2 more.');
    expect(readFileSync(join(__dirname, 'blog-tag-input.scss'), 'utf8')).toContain(
      'absolute inset-x-0 top-full',
    );
  });

  it('announces additions, removals and debounced results with plural forms through one status line', async () => {
    const { field, root, type, update } = await setup();
    await type('Fresh', 'Enter');
    expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'Tag "Fresh" added. 1 tag chosen.',
    );
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
    await update();
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'Tag "Fresh" removed. 0 tags chosen.',
    );
    // The test moves the clock of the pause; rendering stays real and may take as long as it likes (issue 3033).
    jest.useFakeTimers({
      doNotFake: ['Date', 'performance', 'queueMicrotask', 'requestAnimationFrame'],
    });
    await type('ang');
    await jest.advanceTimersByTimeAsync(499);
    expect(root.querySelector('[role="status"]')?.textContent).toContain('removed.');
    await jest.advanceTimersByTimeAsync(1);
    await update();
    jest.useRealTimers();
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      '2 suggestions. Use the up and down arrow keys.',
    );
    const texts = TestBed.inject(TranslocoService);
    await TestBed.inject(AdminLanguage).follow('pl');
    expect(
      texts.translate('admin.blog.tags.added.' + new Intl.PluralRules('pl').select(2), {
        name: 'A',
        count: 2,
      }),
    ).toContain('2 tagi');
    expect(
      texts.translate('admin.blog.tags.added.' + new Intl.PluralRules('pl').select(5), {
        name: 'A',
        count: 5,
      }),
    ).toContain('5 tagów');
  });

  it('shows skeleton and retry states without exposing selected IDs, then labels a missing tag as deleted', async () => {
    const { host, root, field, update, chips } = await setup();
    host.selected.set(['private-raw-id']);
    host.loading.set(true);
    await update();
    expect(root.querySelectorAll('bx-skeleton')).toHaveLength(1);
    expect(chips()).toEqual([]);
    expect(field.disabled).toBe(true);
    host.loading.set(false);
    host.failed.set(true);
    await update();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'The tags could not be loaded.',
    );
    root.querySelector<HTMLButtonElement>('bx-alert button')?.click();
    expect(host.retried()).toBe(true);
    expect(root.textContent).not.toContain('private-raw-id');
    expect(host.selected()).toEqual(['private-raw-id']);
    host.failed.set(false);
    await update();
    expect(chips()).toEqual(['Deleted tag']);
  });
});

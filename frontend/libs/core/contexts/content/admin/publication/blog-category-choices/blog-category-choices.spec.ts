import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type AdminBlogTerm } from '@basic/contexts/blog/api';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';

import { settle } from '../../../../../testing/settle';

import { BlogCategoryChoices } from './blog-category-choices';

interface ChoiceChange {
  readonly id: string;
  readonly checked: boolean;
}

interface MountedChoices {
  readonly fixture: ComponentFixture<BlogCategoryChoices>;
  readonly root: HTMLElement;
  readonly changed: jest.Mock<void, [ChoiceChange]>;
}

function term(id: string, name: string, overrides: Partial<AdminBlogTerm> = {}): AdminBlogTerm {
  return {
    id,
    kind: 'category',
    parentId: null,
    sortOrder: 0,
    depth: 0,
    translations: [{ locale: 'en', name, slug: name.toLowerCase() }],
    postCount: 0,
    childCount: 0,
    paths: { en: name.toLowerCase() },
    missingAncestors: {},
    rootKey: 'blog:categories',
    rootLabels: { en: 'Main topics' },
    ...overrides,
  };
}

async function mount(
  items: readonly AdminBlogTerm[],
  selected: readonly string[],
): Promise<MountedChoices> {
  TestBed.configureTestingModule({
    imports: [BlogCategoryChoices],
    providers: [
      provideTransloco({
        config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
        loader: AdminTranslationLoader,
      }),
    ],
  });
  await TestBed.inject(AdminLanguage).follow('en');
  const fixture = TestBed.createComponent(BlogCategoryChoices);
  fixture.componentRef.setInput('items', items);
  fixture.componentRef.setInput('locale', 'en');
  fixture.componentRef.setInput('selected', selected);
  const changed = jest.fn<void, [ChoiceChange]>();
  fixture.componentInstance.changed.subscribe(changed);
  await settle(fixture);
  return { fixture, root: fixture.nativeElement as HTMLElement, changed };
}

function checkboxes(root: ParentNode): HTMLInputElement[] {
  return Array.from(root.querySelectorAll<HTMLInputElement>('bx-checkbox input[type="checkbox"]'));
}

function button(root: ParentNode, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(
    item => item.textContent?.trim() === label,
  );
  if (found === undefined) throw new Error(`Missing button: ${label}`);
  return found;
}

it('distinguishes equal category names by actual root and path while preserving ID-based membership', async () => {
  const notes = term('first', 'Notes');
  const second = {
    ...notes,
    id: 'second',
    rootKey: 'blog:taxonomy:second',
    rootLabels: { en: 'Studio topics' },
  };
  const { fixture, root, changed } = await mount([notes, second], ['first']);
  const labels = Array.from(root.querySelectorAll('bx-checkbox')).map(item =>
    item.textContent?.trim(),
  );
  expect(labels).toEqual(['Main topics / Notes', 'Studio topics / Notes']);
  const inputs = checkboxes(root);
  expect(inputs[0]?.checked).toBe(true);
  expect(inputs[1]?.checked).toBe(false);
  inputs[1]?.click();
  await settle(fixture);
  expect(changed).toHaveBeenCalledWith({ id: 'second', checked: true });
});

it('keeps a selected trashed category as a retained assignment and removes it only on demand', async () => {
  const selected = Object.freeze(['kept']);
  const { fixture, root, changed } = await mount(
    [
      term('live', 'Live category'),
      term('kept', 'Kept category', { trashed: true }),
      term('gone', 'Gone category', { trashed: true }),
    ],
    selected,
  );
  expect(root.querySelectorAll('bx-checkbox')).toHaveLength(1);
  expect(root.querySelector('bx-checkbox')?.textContent?.trim()).toBe('Live category');
  expect(root.textContent).toContain('Kept category — In the trash');
  expect(root.textContent).not.toContain('Gone category');
  expect(root.querySelectorAll('bx-button')).toHaveLength(1);
  const remove = button(root, 'Remove assignment: Kept category');
  expect(remove.disabled).toBe(false);
  remove.click();
  await settle(fixture);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenCalledWith({ id: 'kept', checked: false });
  expect(selected).toEqual(['kept']);
  fixture.componentRef.setInput('selected', []);
  await settle(fixture);
  expect(root.textContent).not.toContain('In the trash');
  expect(root.textContent).not.toContain('Remove assignment');
  expect(changed).toHaveBeenCalledTimes(1);
});

it('disables unselected choices at twenty selections while selected ones stay removable', async () => {
  const items: AdminBlogTerm[] = [];
  for (let index = 0; index < 21; index += 1) {
    items.push(term(`c${index}`, `Category ${index}`, { sortOrder: index }));
  }
  const twenty = Object.freeze(items.slice(0, 20).map(item => item.id));
  const { fixture, root, changed } = await mount(items, twenty);
  let inputs = checkboxes(root);
  expect(inputs).toHaveLength(21);
  for (const input of inputs.slice(0, 20)) {
    expect(input.checked).toBe(true);
    expect(input.disabled).toBe(false);
  }
  expect(inputs[20]?.checked).toBe(false);
  expect(inputs[20]?.disabled).toBe(true);
  inputs[0]?.click();
  await settle(fixture);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenCalledWith({ id: 'c0', checked: false });
  expect(twenty).toEqual(items.slice(0, 20).map(item => item.id));
  const nineteen = Object.freeze(twenty.slice(1));
  fixture.componentRef.setInput('selected', nineteen);
  await settle(fixture);
  inputs = checkboxes(root);
  expect(inputs[20]?.disabled).toBe(false);
  inputs[20]?.click();
  await settle(fixture);
  expect(changed).toHaveBeenCalledTimes(2);
  expect(changed).toHaveBeenLastCalledWith({ id: 'c20', checked: true });
  expect(nineteen).toEqual(items.slice(1, 20).map(item => item.id));
});

it('reverses checkbox states when the parent replaces the selection without emitting a change', async () => {
  const { fixture, root, changed } = await mount(
    [term('a', 'First category'), term('b', 'Second category')],
    ['a'],
  );
  let inputs = checkboxes(root);
  expect(inputs[0]?.checked).toBe(true);
  expect(inputs[1]?.checked).toBe(false);
  fixture.componentRef.setInput('selected', ['b']);
  await settle(fixture);
  inputs = checkboxes(root);
  expect(inputs[0]?.checked).toBe(false);
  expect(inputs[1]?.checked).toBe(true);
  expect(changed).not.toHaveBeenCalled();
});

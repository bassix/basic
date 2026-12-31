import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type ContentPickerPage, type EditorContentSummary, EditorPagesApi } from '@basic/api';
import { AdminTranslationLoader } from '@basic/features/admin-language';
import { provideTransloco } from '@jsverse/transloco';
import { of, Subject, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../../testing/dialog';
import { settle } from '../../../../../testing/settle';
import { useLanguage } from '../../../../../testing/texts';

import { ContentPicker } from './content-picker';

const ROW: EditorContentSummary = {
  id: 'gallery',
  version: 3,
  name: 'Reference gallery',
  type: 'section',
  blockTypes: ['gallery'],
  trashed: false,
  languages: [{ locale: 'de', state: 'published', unpublishedChanges: false }],
  usedOnCount: 1,
  usedOn: [
    {
      pageId: 'references',
      title: 'References',
      type: 'page',
      path: '/de/referenzen',
      publishedLanguages: ['de'],
    },
  ],
};
const PAGE: ContentPickerPage = { items: [ROW], total: 26, page: 1, pages: 2 };
const contents = jest.fn(() => of(PAGE));

beforeAll(polyfillDialog);
beforeEach(() => {
  contents.mockReset().mockReturnValue(of(PAGE));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: EditorPagesApi, useValue: { contents } },
      provideTransloco({
        config: { availableLangs: ['en', 'fr'], defaultLang: 'en', reRenderOnLangChange: true },
        loader: AdminTranslationLoader,
      }),
    ],
  });
});
afterEach(() => {
  document.body.replaceChildren();
});

async function render(
  open = true,
  mode = 'existing',
  pending = false,
): Promise<ComponentFixture<ContentPicker>> {
  await useLanguage('en');
  const fixture = TestBed.createComponent(ContentPicker);
  fixture.componentRef.setInput('open', open);
  fixture.componentRef.setInput('mode', mode);
  fixture.componentRef.setInput('locale', 'de');
  document.body.append(fixture.nativeElement as HTMLElement);
  if (pending) await flush(fixture);
  else await settle(fixture);
  return fixture;
}

async function flush(fixture: ComponentFixture<ContentPicker>): Promise<void> {
  fixture.detectChanges();
  await new Promise(resolve => setTimeout(resolve));
  fixture.detectChanges();
}

function button(root: HTMLElement, text: string): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find(
    node => node.textContent?.trim() === text,
  );
  if (!found) throw new Error(`Missing button ${text}`);
  return found;
}

it('does not read while closed; opening fetches page one and orders status before usage', async () => {
  const fixture = await render(false);
  expect(contents).not.toHaveBeenCalled();
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  expect(contents).toHaveBeenCalledWith('', '', 1, 'en');
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('.badges')?.children[0]?.tagName).toBe('BX-BADGE');
  expect(root.querySelector('.badges')?.textContent).toContain('Published');
  expect(root.querySelector('.badges')?.children[1]?.tagName).toBe('BX-CHIP');
  expect(root.textContent).toContain('Used on 1 page');
  expect(root.querySelector('bx-pagination select')).toBeNull();
});

it('submits search, resets paging on filter changes and cancels superseded and closed reads', async () => {
  const first = new Subject<ContentPickerPage>();
  const second = new Subject<ContentPickerPage>();
  contents.mockReturnValueOnce(first).mockReturnValueOnce(second);
  const fixture = await render(true, 'existing', true);
  const root = fixture.nativeElement as HTMLElement;
  const field = root.querySelector<HTMLInputElement>('input[type=search]');
  if (!field) throw new Error('Missing search');
  field.value = 'Gallery';
  field.dispatchEvent(new Event('input'));
  await flush(fixture);
  expect(contents).toHaveBeenCalledTimes(1);
  field.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  await flush(fixture);
  expect(contents).toHaveBeenLastCalledWith('Gallery', '', 1, 'en');
  expect(first.observed).toBe(false);
  first.next({ ...PAGE, items: [{ ...ROW, name: 'Stale result' }] });
  second.next(PAGE);
  second.complete();
  await flush(fixture);
  expect(root.textContent).not.toContain('Stale result');
  button(root, '2').click();
  await flush(fixture);
  expect(contents).toHaveBeenLastCalledWith('Gallery', '', 2, 'en');
  const select = root.querySelector<HTMLSelectElement>('bx-select select');
  if (!select) throw new Error('Missing usage filter');
  select.value = 'unused';
  select.dispatchEvent(new Event('change'));
  await flush(fixture);
  expect(contents).toHaveBeenLastCalledWith('Gallery', 'unused', 1, 'en');
  const pending = new Subject<ContentPickerPage>();
  contents.mockReturnValueOnce(pending);
  select.value = 'used';
  select.dispatchEvent(new Event('change'));
  await flush(fixture);
  expect(pending.observed).toBe(true);
  fixture.componentRef.setInput('open', false);
  expect(fixture.componentInstance.open()).toBe(false);
  await settle(fixture);
  expect(pending.observed).toBe(false);
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  expect(contents).toHaveBeenLastCalledWith('', '', 1, 'en');
  expect(root.querySelector<HTMLInputElement>('input[type=search]')?.value).toBe('');
});

it('prevents duplicate attachment but permits copying an already attached content without a write', async () => {
  const fixture = await render();
  fixture.componentRef.setInput('selectedIds', ['gallery']);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  expect(root.textContent).toContain('Already on this page');
  expect(
    [...root.querySelectorAll('button')].some(node => node.textContent?.trim() === 'Add to page'),
  ).toBe(false);
  fixture.componentRef.setInput('mode', 'copy');
  await settle(fixture);
  const chosen = jest.fn();
  fixture.componentInstance.chosen.subscribe(chosen);
  button(root, 'Add a copy').click();
  await settle(fixture);
  expect(fixture.componentInstance.open()).toBe(false);
  expect(chosen).toHaveBeenCalledTimes(1);
  expect(chosen).toHaveBeenCalledWith(ROW);
  expect(contents).toHaveBeenCalledTimes(1);
});

it('keeps failure visible and retries the same read', async () => {
  contents.mockReturnValueOnce(throwError(() => new Error('Unavailable')));
  const fixture = await render();
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelector('bx-error-state')?.textContent).toContain(
    'The content could not be loaded.',
  );
  button(root, 'Try again').click();
  await settle(fixture);
  expect(contents).toHaveBeenCalledTimes(2);
  expect(root.textContent).toContain('Reference gallery');
});

it('requests related titles in the interface language independently of the content language', async () => {
  const fixture = await render(false);
  fixture.componentRef.setInput('locale', 'de');
  fixture.componentRef.setInput('open', true);
  await settle(fixture);
  expect(contents).toHaveBeenLastCalledWith('', '', 1, 'en');
  await useLanguage('fr');
  await settle(fixture);
  expect(contents).toHaveBeenLastCalledWith('', '', 1, 'fr');
  expect(fixture.componentInstance.locale()).toBe('de');
});

import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { polyfillDialog } from '../../../../testing/dialog';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { ContentEditorDemo } from './content-editor-demo';

beforeAll(polyfillDialog);
afterEach(() => {
  document.body.replaceChildren();
});

it.each([
  ['body', 'Edit content', 'Used on 0 pages'],
  ['trash', 'Trash', 'Restore content'],
] as const)(
  'labels the %s example and uses the screen copy without inline usage code',
  async (mode, label, copy) => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
    await useLanguage('en');
    const fixture = TestBed.createComponent(ContentEditorDemo);
    fixture.componentRef.setInput('mode', mode);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('.part-label')?.textContent?.trim()).toBe(label);
    expect(root.textContent).toContain(copy);
    expect(root.querySelectorAll('code')).toHaveLength(0);
  },
);

it('demonstrates the real picker with two fixture pages and a local choice', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
  await useLanguage('en');
  const fixture = TestBed.createComponent(ContentEditorDemo);
  fixture.componentRef.setInput('mode', 'picker');
  const root = fixture.nativeElement as HTMLElement;
  document.body.append(root);
  await settle(fixture);
  root.querySelector<HTMLButtonElement>('bx-button button')?.click();
  await settle(fixture);
  expect(root.querySelectorAll('.rows > li')).toHaveLength(25);
  const second = [...root.querySelectorAll('bx-pagination button')].find(
    button => button.textContent?.trim() === '2',
  );
  if (!(second instanceof HTMLButtonElement)) throw new Error('Missing fixture page two');
  second.click();
  await settle(fixture);
  expect(root.querySelectorAll('.rows > li')).toHaveLength(1);
  expect(root.querySelector('.rows h3')?.textContent).toBe('Service introduction 26');
  root.querySelector<HTMLButtonElement>('.rows bx-button button')?.click();
  await settle(fixture);
  expect(root.querySelector<HTMLDialogElement>('dialog')?.open).toBe(false);
  expect(root.querySelector(':scope > .note')?.textContent).toBe('Service introduction 26');
});

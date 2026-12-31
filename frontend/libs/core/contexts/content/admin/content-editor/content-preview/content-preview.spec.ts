import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { EditorPagesApi } from '@basic/api';
import { BLOCK_PREVIEW_LOADER, type PublicBlock, provideBlockComponents } from '@basic/components';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { of, throwError } from 'rxjs';

import { polyfillDialog } from '../../../../../testing/dialog';
import { settle } from '../../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../../testing/texts';

import { ContentPreview } from './content-preview';

@Component({ template: `<h2>{{ 'home.heading' | transloco }}</h2>`, imports: [TranslocoPipe] })
class ProjectBlock {
  public readonly block = input.required<PublicBlock>();
}

async function render(permitted = true) {
  polyfillDialog();
  const load = jest.fn((locale: string) =>
    Promise.resolve({ home: { heading: `Public ${locale}` } }),
  );
  const preview = jest.fn(() =>
    of({ contents: [{ blocks: [{ type: 'x-preview', fields: {} }] }] }),
  );
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideBlockComponents({
        'x-preview': { loadComponent: () => Promise.resolve(ProjectBlock) },
      }),
      { provide: BLOCK_PREVIEW_LOADER, useValue: { getTranslation: load } },
      { provide: EditorPagesApi, useValue: { preview } },
    ],
  });
  await useLanguage();
  const text = TestBed.inject(TranslocoService);
  text.setTranslation({ admin: { page: { editor: { preview: 'Preview page' } } } }, 'en', {
    merge: true,
  });
  const fixture = TestBed.createComponent(ContentPreview);
  document.body.append(fixture.nativeElement as HTMLElement);
  const contents = [{ blocks: [{ type: 'x-preview', version: 1, shared: {}, translations: {} }] }];
  fixture.componentRef.setInput('contents', contents);
  fixture.componentRef.setInput('locale', 'en');
  fixture.componentRef.setInput('permitted', permitted);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const opener = root.querySelector<HTMLButtonElement>('[data-page-preview] button');
  if (!opener) throw new Error('Missing preview trigger');
  return { fixture, root, opener, text, load, preview, contents };
}

it.each(SUPPORTED_LOCALES)(
  'loads only the previewed public language (%s) without changing admin texts',
  async locale => {
    const { fixture, root, opener, text, load, preview, contents } = await render();
    fixture.componentRef.setInput('locale', locale);
    await settle(fixture);
    expect(load).not.toHaveBeenCalled();
    opener.click();
    await settle(fixture);
    await settle(fixture);
    expect(preview).toHaveBeenCalledWith(locale, contents);
    expect(load.mock.calls).toEqual([[locale]]);
    expect(root.querySelector('dialog[open] bx-blocks h2')?.textContent).toBe(`Public ${locale}`);
    expect(text.getActiveLang()).toBe('en');
    expect(opener.textContent?.trim()).toBe('Preview page');
    expect(text.getTranslation('en')['home.heading']).toBeUndefined();
    const dialog = root.querySelector<HTMLDialogElement>('dialog[open]');
    dialog?.close();
    await settle(fixture);
    expect(document.activeElement).toBe(opener);
  },
);

it('keeps the existing endpoint permission gate and reports preview failures', async () => {
  const { fixture, opener, preview, root } = await render(false);
  opener.click();
  expect(preview).not.toHaveBeenCalled();
  fixture.componentRef.setInput('permitted', true);
  await settle(fixture);
  preview.mockReturnValueOnce(throwError(() => new Error('Unavailable')));
  const failed = jest.fn();
  fixture.componentInstance.failed.subscribe(failed);
  opener.click();
  await settle(fixture);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(opener.disabled).toBe(false);
});

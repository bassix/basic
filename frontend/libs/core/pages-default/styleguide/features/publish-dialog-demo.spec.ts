import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { LanguageStrip } from '@basic/contexts/content/publication';

import { polyfillDialog } from '../../../testing/dialog';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { PublishDialogDemo } from './publish-dialog-demo';

beforeAll(polyfillDialog);
afterEach(() => document.body.replaceChildren());

it('demonstrates real page language states and the shared-content publication warning with local state only', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
  await useLanguage('en');
  const fixture = TestBed.createComponent(PublishDialogDemo);
  fixture.componentRef.setInput('variant', 'page');
  const root = fixture.nativeElement as HTMLElement;
  document.body.append(root);
  await settle(fixture);
  expect(root.querySelector('bx-language-strip')).toBeNull();
  const disclosure = root.querySelector<HTMLDetailsElement>('bx-accordion-item details');
  if (!disclosure) throw new Error('Missing language-status example');
  disclosure.open = true;
  disclosure.dispatchEvent(new Event('toggle'));
  await settle(fixture);
  const strip = fixture.debugElement.query(By.directive(LanguageStrip))
    .componentInstance as LanguageStrip;
  expect(strip.entity()).toBe('page');
  expect(strip.pageVersion()).toBe(7);
  expect(root.querySelectorAll('li.row')).toHaveLength(7);
  const states = [...root.querySelectorAll('li.row')].map(row => [
    row.querySelector('.language')?.getAttribute('lang'),
    row.getAttribute('data-state'),
  ]);
  expect(states).toEqual([
    ['en', 'published'],
    ['de', 'published'],
    ['pl', 'not_planned'],
    ['fr', 'draft'],
    ['es', 'not_planned'],
    ['nl', 'not_planned'],
    ['it', 'not_planned'],
  ]);
  const english = root.querySelector('.language[lang=en]')?.closest('li.row');
  const german = root.querySelector('.language[lang=de]')?.closest('li.row');
  const publish = english?.querySelector<HTMLButtonElement>('bx-button button');
  if (!publish) throw new Error('Missing English publication action');
  publish.click();
  await settle(fixture);
  const dialog = root.querySelector('bx-publish-dialog dialog[open]');
  expect(dialog?.textContent).toContain('"Home" and its contents become public in English.');
  expect(dialog?.querySelector('.shared-warning')?.textContent).toContain(
    'This also updates 1 other page',
  );
  expect(dialog?.textContent).toContain('Service introduction');
  expect(dialog?.textContent).toContain('Services');
  const confirm = [...(dialog?.querySelectorAll<HTMLButtonElement>('footer button') ?? [])].find(
    button => button.textContent?.trim() === 'Publish',
  );
  if (!confirm) throw new Error('Missing example confirmation');
  confirm.click();
  await settle(fixture);
  expect(root.querySelector('dialog[open]')).toBeNull();
  expect(english?.textContent).not.toContain('Unpublished changes');
  expect(german?.textContent).toContain('Unpublished changes');
});

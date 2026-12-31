import { TestBed } from '@angular/core/testing';
import { type EditorLanguage } from '@basic/api';
import { TranslocoService } from '@jsverse/transloco';

import admin from '../../../i18n/en/admin.json';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { ListLanguageStates, languageGroups } from './list-language-states';

it('groups publication and changes separately, names each language and uses warning for drafts', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(ListLanguageStates);
  fixture.componentRef.setInput('languages', [
    { locale: 'de', state: 'published', unpublishedChanges: false },
    { locale: 'en', state: 'published', unpublishedChanges: true },
    { locale: 'fr', state: 'draft', unpublishedChanges: false },
    { locale: 'pl', state: 'absent', unpublishedChanges: false },
  ]);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  expect(host.querySelector('[aria-label="Published: German, English"]')).not.toBeNull();
  expect([...host.querySelectorAll('abbr')].map(code => code.title)).toEqual([
    'German',
    'English',
    'English',
    'French',
  ]);
  expect(host.querySelector('bx-badge[data-tone="warning"]')).not.toBeNull();
  expect(host.textContent).not.toContain('PL');
});

it('names the languages that were planned and never came (issue 3055)', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(ListLanguageStates);
  fixture.componentRef.setInput('languages', [
    { locale: 'de', state: 'scheduled', overdue: true, unpublishedChanges: false },
    { locale: 'en', state: 'scheduled', overdue: false, unpublishedChanges: false },
  ]);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  expect(host.querySelector('[aria-label="Not published on time: German"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Scheduled: German, English"]')).not.toBeNull();
});

it('orders groups by state, keeps input locale order and lists published changes in both groups', () => {
  const languages: readonly EditorLanguage[] = Object.freeze([
    Object.freeze<EditorLanguage>({ locale: 'pl', state: 'draft', unpublishedChanges: true }),
    Object.freeze<EditorLanguage>({ locale: 'de', state: 'published', unpublishedChanges: true }),
    Object.freeze<EditorLanguage>({ locale: 'it', state: 'not_planned', unpublishedChanges: true }),
    Object.freeze<EditorLanguage>({ locale: 'fr', state: 'scheduled', unpublishedChanges: true }),
    Object.freeze<EditorLanguage>({ locale: 'en', state: 'published', unpublishedChanges: false }),
    Object.freeze<EditorLanguage>({ locale: 'nl', state: 'absent', unpublishedChanges: true }),
  ]);
  expect(languageGroups(languages)).toEqual([
    { state: 'published', locales: ['de', 'en'] },
    { state: 'changes', locales: ['de'] },
    { state: 'scheduled', locales: ['fr'] },
    { state: 'draft', locales: ['pl'] },
  ]);
});

it.each<[string, readonly EditorLanguage[]]>([
  ['empty input', []],
  [
    'only absent and not_planned records with unpublished changes',
    [
      { locale: 'nl', state: 'absent', unpublishedChanges: true },
      { locale: 'it', state: 'not_planned', unpublishedChanges: true },
    ],
  ],
])('produces no groups for %s', (_label, languages) => {
  expect(languageGroups(languages)).toEqual([]);
});

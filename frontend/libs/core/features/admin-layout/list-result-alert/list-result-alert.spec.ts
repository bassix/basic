import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';

import admin from '../../../i18n/en/admin.json';
import { find, frame } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { type AdminListResult } from '../admin-list-selection';

import { ListResultAlert } from './list-result-alert';

it('lists every refusal with its reason and excludes changed items', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(ListResultAlert);
  fixture.componentRef.setInput('result', {
    counts: { changed: 1, skipped: 2 },
    rows: [
      { id: 'a', label: 'Changed', outcome: 'changed' },
      { id: 'b', label: 'Private', outcome: 'skipped', reason: 'forbidden' },
      { id: 'c', label: 'Gone', outcome: 'skipped', reason: 'missing' },
    ],
  });
  await settle(fixture);
  await frame();
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  expect(
    [...host.querySelectorAll('li')].map(item => item.textContent?.replace(/\s+/g, ' ').trim()),
  ).toEqual(['Private: Missing permission.', 'Gone: This item no longer exists.']);
  expect(host.getAttribute('tabindex')).toBe('-1');
});

it.each([
  { changedLabel: 'moved', status: '2 moved to the trash.' },
  { changedLabel: 'restored', status: '2 restored as drafts.' },
  { changedLabel: 'deleted', status: '2 permanently deleted.' },
])('forwards the $changedLabel action label to the status', async ({ changedLabel, status }) => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(ListResultAlert);
  const result: AdminListResult = {
    counts: { changed: 2, unchanged: 0, skipped: 0, failed: 0, unknown: 0 },
    rows: [
      { id: 'a', label: 'First', outcome: 'changed' },
      { id: 'b', label: 'Second', outcome: 'changed' },
    ],
  };
  fixture.componentRef.setInput('result', result);
  fixture.componentRef.setInput('changedLabel', changedLabel);
  await settle(fixture);
  await frame();
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  expect(find<HTMLParagraphElement>(host, 'p[role="status"]').textContent?.trim()).toBe(status);
  expect(host.querySelectorAll('li')).toHaveLength(0);
});

it('replaces stale details and status when the result changes', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(ListResultAlert);
  const initial: AdminListResult = {
    counts: { changed: 1, unchanged: 1, skipped: 1, failed: 1, unknown: 1 },
    rows: [
      { id: 'a', label: 'Changed', outcome: 'changed' },
      { id: 'b', label: 'Stable', outcome: 'unchanged' },
      { id: 'c', label: 'Skipped', outcome: 'skipped', reason: 'unattempted' },
      {
        id: 'd',
        label: 'Failed',
        outcome: 'failed',
        reason: 'conflict',
        detail: 'Reload this row.',
      },
      { id: 'e', label: 'Uncertain', outcome: 'unknown' },
    ],
  };
  fixture.componentRef.setInput('result', initial);
  await settle(fixture);
  await frame();
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  expect(
    [...host.querySelectorAll('li')].map(item => item.textContent?.replace(/\s+/g, ' ').trim()),
  ).toEqual([
    'Stable: Already in this state.',
    'Skipped: Not attempted.',
    'Reload this row.',
    'Uncertain: Result unknown. Check this item before trying again.',
  ]);
  expect(find<HTMLParagraphElement>(host, 'p[role="status"]').textContent?.trim()).toBe(
    '1 changed, 1 unchanged, 1 skipped, 1 failed, 1 unknown.',
  );

  const replacement: AdminListResult = {
    counts: { changed: 2, unchanged: 0, skipped: 0, failed: 0, unknown: 0 },
    rows: [
      { id: 'a', label: 'First', outcome: 'changed' },
      { id: 'b', label: 'Second', outcome: 'changed' },
    ],
  };
  fixture.componentRef.setInput('result', replacement);
  await settle(fixture);
  await frame();
  fixture.detectChanges();
  expect(find<HTMLParagraphElement>(host, 'p[role="status"]').textContent?.trim()).toBe(
    '2 changed.',
  );
  expect(host.querySelectorAll('li')).toHaveLength(0);
  for (const previous of initial.rows) expect(host.textContent).not.toContain(previous.label);
  expect(host.textContent).not.toContain('Reload this row.');
});

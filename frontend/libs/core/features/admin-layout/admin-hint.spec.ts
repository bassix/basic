import { DOCUMENT } from '@angular/common';
import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';

import { ActionBar } from '../../components/action-bar/action-bar';
import { Button } from '../../components/button/button';
import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { AdminHint } from './admin-hint';
import { type AdminHintId, AdminHints } from './admin-hints';

@Component({
  imports: [AdminHint],
  template:
    '<bx-admin-hint hintId="pages.help" label="Structure">How structure works.</bx-admin-hint>',
})
class Host {}

@Component({
  imports: [ActionBar, AdminHint, Button],
  template: `@for (section of sections; track section.id) {
    <bx-action-bar>
      <bx-button bar-actions>New</bx-button>
      <ng-container bar-summary>
        <span>12 entries</span>
        <bx-admin-hint compact [hintId]="section.id" [label]="section.label">Explanation</bx-admin-hint>
      </ng-container>
    </bx-action-bar>
  }`,
})
class CompactHost {
  public readonly sections: readonly { id: AdminHintId; label: string }[] = [
    { id: 'newsletter.lists', label: 'About lists' },
    { id: 'newsletter.segments', label: 'About segments' },
  ];
}

describe('AdminHint', () => {
  let fixture: ComponentFixture<Host>;
  let root: HTMLElement;
  let store: Storage;
  const key = 'bx_admin_hints:A';

  async function render(): Promise<void> {
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    root = fixture.nativeElement as HTMLElement;
  }
  const toggle = (): HTMLButtonElement => find(root, '.toggle');
  const panel = (): HTMLElement => find(root, '[role="note"]');
  const dismiss = (): void => {
    find<HTMLButtonElement>(root, 'bx-button button').click();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: AdminSession, useValue: { me: () => ({ id: 'A' }) } },
      ],
    });
    const storage = TestBed.inject(DOCUMENT).defaultView?.localStorage;
    if (!storage) throw new Error('Missing test storage');
    store = storage;
    store.clear();
    await useLanguage();
  });

  afterEach(() => jest.restoreAllMocks());

  it('keeps compact count/disclosure after New, with independent panels and Hide focus return', () => {
    const compact = TestBed.createComponent(CompactHost);
    compact.detectChanges();
    const element = compact.nativeElement as HTMLElement;
    const summary = find(element, '.summary');
    const trigger = find<HTMLButtonElement>(summary, '.toggle');
    const note = find<HTMLElement>(summary, '[role="note"]');
    const other = element.querySelectorAll<HTMLElement>('[role="note"]')[1];
    expect(summary.previousElementSibling?.classList.contains('actions')).toBe(true);
    expect(find(summary, 'span').textContent).toBe('12 entries');
    expect(trigger.getAttribute('aria-label')).toBe('About lists');
    expect(trigger.querySelector('span')).toBeNull();
    expect(trigger.getAttribute('aria-controls')).toBe(note.id);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.click();
    compact.detectChanges();
    expect(note.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(other?.hidden).toBe(true);
    find<HTMLButtonElement>(note, 'button').click();
    compact.detectChanges();
    expect(note.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(TestBed.inject(DOCUMENT).activeElement).toBe(trigger);
  });

  it('starts folded, persists toggle changes, and closes with focus on the toggle', async () => {
    await render();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(toggle().getAttribute('aria-controls')).toBe(panel().id);
    expect(panel().hidden).toBe(true);
    toggle().click();
    fixture.detectChanges();
    expect(panel().hidden).toBe(false);
    expect(panel().textContent).toContain('How structure works.');
    expect(find(root, 'bx-button').textContent).toContain('Hide hint');
    expect(store.getItem(key)).toBe('["pages.help"]');
    toggle().click();
    fixture.detectChanges();
    expect(panel().hidden).toBe(true);
    expect(store.getItem(key)).toBe('[]');
    toggle().click();
    fixture.detectChanges();
    dismiss();
    expect(panel().hidden).toBe(true);
    expect(TestBed.inject(DOCUMENT).activeElement).toBe(toggle());
    expect(store.getItem(key)).toBe('[]');
  });

  it.each([true, false])('restores opened=%s with a new service instance', async opened => {
    await render();
    toggle().click();
    fixture.detectChanges();
    if (!opened) dismiss();
    fixture.destroy();
    const previous = TestBed.inject(AdminHints);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: AdminSession, useValue: { me: () => ({ id: 'A' }) } },
      ],
    });
    await useLanguage();
    await render();
    expect(TestBed.inject(AdminHints)).not.toBe(previous);
    expect(panel().hidden).toBe(!opened);
    expect(toggle().getAttribute('aria-expanded')).toBe(String(opened));
  });

  it.each(['blocked', 'malformed', 'wrong shape'])(
    'falls back to memory for %s storage',
    async mode => {
      if (mode === 'blocked') {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
          throw new Error('Blocked');
        });
      } else {
        store.setItem(key, mode === 'malformed' ? '{' : '{}');
      }
      const set = jest.spyOn(Storage.prototype, 'setItem');
      await render();
      expect(panel().hidden).toBe(true);
      toggle().click();
      fixture.detectChanges();
      expect(panel().hidden).toBe(false);
      fixture.destroy();
      await render();
      expect(panel().hidden).toBe(false);
      dismiss();
      expect(panel().hidden).toBe(true);
      expect(set).not.toHaveBeenCalled();
      fixture.destroy();
      await render();
      expect(panel().hidden).toBe(true);
    },
  );

  it('ignores never-fold states and unknown stored ids', async () => {
    store.setItem(
      key,
      '["security","validation","failure","publication","blocked","job.progress"]',
    );
    await render();
    expect(panel().hidden).toBe(true);
    const hints = TestBed.inject(AdminHints);
    hints.open('failure' as AdminHintId);
    expect(hints.opened('failure' as AdminHintId)).toBe(false);
    toggle().click();
    fixture.detectChanges();
    expect(JSON.parse(store.getItem(key) ?? '')).toEqual(['pages.help']);
  });
});

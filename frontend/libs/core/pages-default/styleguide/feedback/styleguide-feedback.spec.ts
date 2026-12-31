import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { ALERT_ROLES, StyleguideFeedback } from './styleguide-feedback';

/** The sections this part renders. */
const FEEDBACK_SECTIONS = [
  { anchor: 'feedback' },
  { anchor: 'feedback-loading' },
  { anchor: 'feedback-states' },
] as const;

@Component({
  imports: [StyleguideFeedback],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-feedback />',
})
class Host {}

interface Rendered {
  fixture: ComponentFixture<Host>;
  root: HTMLElement;
  update: () => Promise<void>;
}

async function render(): Promise<Rendered> {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);
  const update = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    await frame();
    fixture.detectChanges();
  };

  await update();
  await update();

  return { fixture, root: fixture.nativeElement as HTMLElement, update };
}

const section = (root: HTMLElement, anchor: string): HTMLElement =>
  find(root, `bx-styleguide-section > section#${anchor}`);
const button = (root: ParentNode, name: string): HTMLButtonElement => {
  const found = Array.from(root.querySelectorAll('button')).find(item =>
    item.textContent?.includes(name),
  );

  if (!found) {
    throw new Error(`no button "${name}"`);
  }

  return found;
};
const roleOf = (alert: Element): string | null =>
  alert.querySelector('[role="alert"], [role="status"]')?.getAttribute('role') ?? null;

describe('StyleguideFeedback', () => {
  it('gives every section a heading, a "When to use" line, an example, collapsible code and a keyboard list', async () => {
    const { root } = await render();

    for (const { anchor } of FEEDBACK_SECTIONS) {
      const item = section(root, anchor);

      expect(item.querySelector('h2')?.textContent?.trim().length).toBeGreaterThan(3);
      expect(item.querySelector('.when')?.textContent?.trim().length).toBeGreaterThan(20);
      expect(item.querySelector('.example')?.children.length).toBeGreaterThan(0);
      expect({ anchor, code: item.querySelector('details pre code') !== null }).toEqual({
        anchor,
        code: true,
      });
      expect(item.querySelectorAll('bx-styleguide-notes li').length).toBeGreaterThanOrEqual(3);
    }
  });

  it('shows no missing translation: no text of the part is a raw key', async () => {
    const { root } = await render();

    expect(root.textContent).not.toMatch(/styleguide\.[a-z]/);
    expect(root.textContent).not.toMatch(
      /\b(alert|errorState|rateLimit|spinner|skeleton)\.[a-z]+\b/,
    );
  });

  describe('alert', () => {
    it('shows the four tones with the role that is documented for each', async () => {
      const { root } = await render();
      const alerts = Array.from(root.querySelectorAll('[data-testid="alerts"] bx-alert'));

      expect(alerts.map(alert => alert.getAttribute('data-tone'))).toEqual(
        ALERT_ROLES.map(item => item.tone),
      );
      expect(alerts.map(roleOf)).toEqual(ALERT_ROLES.map(item => item.role));
      expect(alerts.map(alert => find(alert, '.title').textContent?.trim())).toEqual([
        'Information',
        'Success',
        'Warning',
        'Error',
      ]);
    });

    it('documents info and success as polite and warning and error as assertive', async () => {
      const { root } = await render();
      const rows = Array.from(section(root, 'feedback').querySelectorAll('.scroll tbody tr')).map(
        row => Array.from(row.querySelectorAll('th, td')).map(cell => cell.textContent?.trim()),
      );

      expect(rows).toEqual([
        ['Information', 'role="status"', 'aria-live="polite"'],
        ['Success', 'role="status"', 'aria-live="polite"'],
        ['Warning', 'role="alert"', 'aria-live="assertive"'],
        ['Error', 'role="alert"', 'aria-live="assertive"'],
      ]);
    });

    it('shows alerts with a heading, and a warning that is polite by choice', async () => {
      const { root } = await render();
      const alerts = Array.from(
        section(root, 'feedback').querySelectorAll('.part:nth-of-type(2) bx-alert'),
      );

      expect(alerts.map(roleOf)).toEqual(['status', 'alert', 'status']);
      expect(
        find(alerts[1] as HTMLElement, '.title')
          .textContent?.replace(/\s+/g, ' ')
          .trim(),
      ).toBe('Error: Payment failed');
    });

    it('adds a message when a button is pressed, in the live region of its tone, and removes them again', async () => {
      const { root, update } = await render();
      const added = find(root, '[data-testid="added"]');

      expect(added.children).toHaveLength(0);
      button(section(root, 'feedback'), 'Add an error message').click();
      await update();
      button(section(root, 'feedback'), 'Add a success message').click();
      await update();
      expect(Array.from(added.querySelectorAll('bx-alert')).map(roleOf)).toEqual([
        'alert',
        'status',
      ]);

      button(section(root, 'feedback'), 'Remove messages').click();
      await update();
      expect(added.children).toHaveLength(0);
    });
  });

  describe('skeleton, spinner and progress', () => {
    it('shows three skeletons that are busy and hidden from screen readers', async () => {
      const { root } = await render();
      const skeletons = Array.from(
        section(root, 'feedback-loading').querySelectorAll('bx-skeleton'),
      );

      expect(skeletons.map(item => item.getAttribute('data-shape'))).toEqual([
        'text',
        'block',
        'circle',
      ]);
      expect(skeletons.every(item => item.getAttribute('aria-busy') === 'true')).toBe(true);
      expect(
        skeletons.every(
          item => item.querySelector('.shapes')?.getAttribute('aria-hidden') === 'true',
        ),
      ).toBe(true);
    });

    it('shows spinners in three sizes and one with its own text, all busy', async () => {
      const { root } = await render();
      const spinners = Array.from(section(root, 'feedback-loading').querySelectorAll('bx-spinner'));

      expect(spinners.map(item => item.getAttribute('data-size'))).toEqual([
        'sm',
        'md',
        'lg',
        'md',
      ]);
      expect(spinners.every(item => item.getAttribute('aria-busy') === 'true')).toBe(true);
      expect(spinners.map(item => item.querySelector('[role="status"]')?.textContent)).toEqual([
        'Loading',
        'Loading',
        'Loading',
        'Loading messages',
      ]);
    });

    it('shows progress at 0, 65 and 100 percent and without a value', async () => {
      const { root } = await render();
      const bars = Array.from(
        section(root, 'feedback-loading').querySelectorAll<HTMLProgressElement>('.tiles progress'),
      );

      expect(bars.map(bar => (bar.hasAttribute('value') ? bar.value : null))).toEqual([
        0,
        65,
        100,
        null,
      ]);
      expect(bars.map(bar => bar.getAttribute('aria-valuetext'))).toEqual([
        '0%',
        '65%',
        '100%',
        'In progress',
      ]);
    });

    it('advances the live progress by 20 percent up to 100 and starts again', async () => {
      const { root, update } = await render();
      const bar = find<HTMLProgressElement>(root, '[data-testid="live-progress"] progress');

      expect(bar.value).toBe(40);
      button(section(root, 'feedback-loading'), 'Advance by 20').click();
      await update();
      expect(bar.value).toBe(60);
      for (let i = 0; i < 4; i += 1) {
        button(section(root, 'feedback-loading'), 'Advance by 20').click();
      }
      await update();
      expect(bar.value).toBe(100);
      button(section(root, 'feedback-loading'), 'Start again').click();
      await update();
      expect(bar.value).toBe(0);
    });
  });

  describe('empty state, error state and rate limit', () => {
    it('shows two empty states with a heading each, and a button only where there is a next step', async () => {
      const { root } = await render();
      const states = Array.from(
        section(root, 'feedback-states').querySelectorAll('bx-empty-state'),
      );

      expect(states.map(state => find(state, '.heading').textContent)).toEqual([
        'No messages yet',
        'Nothing found',
      ]);
      expect(states[0]?.querySelector('.actions button')).not.toBeNull();
      expect(states[1]?.querySelector('.actions button')).toBeNull();
    });

    it('shows a full error state with a retry button and one with a title only, both alerts', async () => {
      const { root } = await render();
      const states = Array.from(
        section(root, 'feedback-states').querySelectorAll('bx-error-state'),
      );

      expect(states).toHaveLength(2);
      expect(states.every(state => state.querySelectorAll('[role="alert"]').length === 1)).toBe(
        true,
      );
      expect(
        Array.from(states[0]?.querySelectorAll('dt') ?? []).map(term => term.textContent),
      ).toEqual(['Status', 'Type', 'Instance']);
      expect(find(states[0] as HTMLElement, '.actions button').textContent).toContain('Try again');
      expect(states[1]?.querySelector('dl')).toBeNull();
    });

    it('prints the problem JSON with the five members of RFC 9457 and the same texts as the error state', async () => {
      const { root } = await render();
      const json = JSON.parse(find(root, '[data-testid="problem-json"]').textContent) as Record<
        string,
        unknown
      >;
      const state = find(root, 'bx-error-state');

      expect(Object.keys(json)).toEqual(['type', 'title', 'status', 'detail', 'instance']);
      expect(json['status']).toBe(503);
      expect(json['title']).toBe(find(state, '.heading').textContent);
      expect(json['detail']).toBe(find(state, '.detail').textContent);
      expect(find(root, '.json pre').getAttribute('tabindex')).toBe('0');
    });

    it('shows the 429 notice as a polite status with the wait in words, and no alert', async () => {
      const { root } = await render();
      const notices = Array.from(
        section(root, 'feedback-states').querySelectorAll('.pair bx-rate-limit-notice'),
      );

      expect(notices.map(roleOf)).toEqual(['status', 'status']);
      expect(notices.map(notice => find(notice, '.text').textContent?.trim())).toEqual([
        'Please try again in 2 minutes, 30 seconds.',
        'Please try again in 1 hour, 2 minutes, 5 seconds.',
      ]);
    });

    it('shows the notice when the button is pressed and hides it again', async () => {
      const { root, update } = await render();
      const slot = find(root, '[data-testid="limited"]');

      expect(slot.children).toHaveLength(0);
      button(section(root, 'feedback-states'), 'Send too many requests').click();
      await update();
      expect(roleOf(find(slot, 'bx-rate-limit-notice'))).toBe('status');
      expect(find(slot, '.text').textContent).toContain('45 seconds');
      button(section(root, 'feedback-states'), 'Hide the notice').click();
      await update();
      expect(slot.children).toHaveLength(0);
    });
  });
});

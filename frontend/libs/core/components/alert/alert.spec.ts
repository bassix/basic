import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find, frame } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { Button } from '../button/button';

import { Alert, type AlertTone } from './alert';

@Component({
  imports: [Alert],
  template: `<bx-alert [tone]="tone()" [heading]="heading()" [live]="live()">Message text</bx-alert>`,
})
class Host {
  public readonly tone = signal<AlertTone>('info');
  public readonly heading = signal<string | undefined>(undefined);
  public readonly live = signal<'polite' | 'assertive' | undefined>(undefined);
}

async function render(): Promise<{ host: Host; root: HTMLElement; update: () => Promise<void> }> {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();
  await frame();
  fixture.detectChanges();

  return {
    host: fixture.componentInstance,
    root: fixture.nativeElement as HTMLElement,
    update: async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      await frame();
      fixture.detectChanges();
    },
  };
}

@Component({
  imports: [Alert, Button],
  template: `<bx-alert
    >The list could not be loaded.<bx-button>Direct</bx-button>
    @if (more()) {
      <bx-button>In a block</bx-button>
    }</bx-alert
  >`,
})
class WithButtons {
  public readonly more = signal(true);
}

describe('Alert', () => {
  it('gives its buttons a place of their own below the text', async () => {
    TestBed.configureTestingModule({ providers: provideCoreTexts() });
    await useLanguage();
    const fixture = TestBed.createComponent(WithButtons);
    const root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    await frame();
    fixture.detectChanges();
    const names = (place: string): string[] =>
      [...root.querySelectorAll(`${place} bx-button`)].map(item => item.textContent?.trim() ?? '');
    expect(find(root, '.text').textContent?.trim()).toBe('The list could not be loaded.');
    expect(names('.text')).toEqual([]);
    expect(names('.text + .alert-buttons')).toEqual(['Direct', 'In a block']);
    fixture.componentInstance.more.set(false);
    fixture.detectChanges();
    expect(names('.alert-buttons')).toEqual(['Direct']);
  });

  it.each([
    ['info', 'status'],
    ['success', 'status'],
    ['warning', 'alert'],
    ['error', 'alert'],
  ] as const)('%s is announced with role %s by default', async (tone, role) => {
    const { host, root, update } = await render();

    host.tone.set(tone);
    await update();

    expect(find(root, '.alert').getAttribute('role')).toBe(role);
    expect(root.querySelectorAll('[role="alert"], [role="status"]')).toHaveLength(1);
  });

  it('lets the owner make a warning polite and an info message assertive', async () => {
    const { host, root, update } = await render();

    host.tone.set('warning');
    host.live.set('polite');
    await update();
    expect(find(root, '.alert').getAttribute('role')).toBe('status');

    host.tone.set('info');
    host.live.set('assertive');
    await update();
    expect(find(root, '.alert').getAttribute('role')).toBe('alert');
  });

  it('says its tone in words: the name of the tone is the title, and the message follows', async () => {
    const { host, root, update } = await render();

    for (const [tone, name] of [
      ['info', 'Information'],
      ['success', 'Success'],
      ['warning', 'Warning'],
      ['error', 'Error'],
    ] as const) {
      host.tone.set(tone);
      await update();

      expect(find(root, '.title').textContent?.trim()).toBe(name);
      expect(find(root, '.text').textContent).toContain('Message text');
      expect(find(root, 'bx-alert').getAttribute('data-tone')).toBe(tone);
    }
  });

  it('keeps the tone for screen readers when it has its own heading', async () => {
    const { host, root, update } = await render();

    host.tone.set('error');
    host.heading.set('Payment failed');
    await update();

    expect(find(root, '.title').textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Error: Payment failed',
    );
    expect(find(root, '.title .visually-hidden').textContent).toContain('Error');
  });

  it('shows a different icon for each tone and hides it from screen readers', async () => {
    const { host, root, update } = await render();
    const shapes = new Set<string>();

    for (const tone of ['info', 'success', 'warning', 'error'] as const) {
      host.tone.set(tone);
      await update();
      const svg = find(root, 'bx-icon svg');

      shapes.add(find(svg, 'path').getAttribute('d') ?? '');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
    }

    expect(shapes.size).toBe(4);
  });
});

@Component({
  imports: [Alert],
  template: `@if (show()) {
    <bx-alert [tone]="tone">Saved</bx-alert>
    }`,
})
class Late {
  public tone: AlertTone = 'success';
  public readonly show = signal(false);
}

describe('Alert as a live region that appears later', () => {
  async function late(
    tone: AlertTone,
  ): Promise<{ root: HTMLElement; show: () => void; again: () => void }> {
    TestBed.configureTestingModule({ providers: provideCoreTexts() });
    await useLanguage();
    const fixture = TestBed.createComponent(Late);

    fixture.componentInstance.tone = tone;
    fixture.detectChanges();
    await fixture.whenStable();

    return {
      root: fixture.nativeElement as HTMLElement,
      show: () => {
        fixture.componentInstance.show.set(true);
        fixture.detectChanges();
      },
      again: () => fixture.detectChanges(),
    };
  }

  it('puts a polite alert into the page as an empty status region first and fills it one frame later', async () => {
    const { root, show, again } = await late('success');

    show();
    const region = find(root, '[role="status"]');

    expect(region.children).toHaveLength(0);
    expect(region.textContent).toBe('');

    again();
    // still empty: the text follows one frame later, not in the same render
    expect(region.children).toHaveLength(0);

    await frame();
    again();
    expect(find(root, '[role="status"]')).toBe(region);
    expect(region.textContent).toContain('Saved');
    expect(region.querySelector('bx-icon')).not.toBeNull();
  });

  it('renders an assertive alert at once, with its text', async () => {
    const { root, show } = await late('error');

    show();

    expect(find(root, '[role="alert"]').textContent).toContain('Saved');
  });
});

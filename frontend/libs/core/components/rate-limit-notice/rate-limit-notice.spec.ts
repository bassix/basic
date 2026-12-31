import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find, frame } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { RateLimitNotice } from './rate-limit-notice';

@Component({
  imports: [RateLimitNotice],
  template: `<bx-rate-limit-notice [retryAfter]="seconds()" />`,
})
class Host {
  public readonly seconds = signal(150);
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

describe('RateLimitNotice', () => {
  it('is a polite live region (status), not an alert: the limit is expected', async () => {
    const { root } = await render();

    expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('says in words that there were too many requests and how long to wait', async () => {
    const { root } = await render();

    expect(find(root, '.title').textContent).toContain('Too many requests');
    expect(find(root, '.text').textContent?.trim()).toBe(
      'Please try again in 2 minutes, 30 seconds.',
    );
  });

  it('shows the wait as fixed text: hours, minutes and seconds, in the language', async () => {
    const { host, root, update } = await render();

    host.seconds.set(3725);
    await update();
    expect(find(root, '.text').textContent).toContain('1 hour, 2 minutes, 5 seconds');

    await useLanguage('de');
    await update();
    expect(find(root, '.text').textContent).toContain('1 Stunde, 2 Minuten und 5 Sekunden');
  });

  it('uses the Polish accusative after za when the language changes', async () => {
    const { host, root, update } = await render();

    host.seconds.set(60);
    await useLanguage('pl');
    await update();
    expect(find(root, '.text').textContent?.trim()).toBe('Proszę spróbować ponownie za 1 minutę.');
  });

  describe('over time', () => {
    afterEach(() => jest.useRealTimers());

    it('does not count down by itself: the text stays the same while minutes pass', async () => {
      // the fake clock is on before the component exists, so every timer and frame it creates is a fake one
      jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
      TestBed.configureTestingModule({ providers: provideCoreTexts() });
      await useLanguage();
      const fixture = TestBed.createComponent(Host);
      const root = fixture.nativeElement as HTMLElement;

      fixture.detectChanges();
      // the live region first stands empty and is filled one frame later: run that frame
      jest.advanceTimersByTime(16);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const before = find(root, '.text').textContent?.trim();

      expect(before).toBe('Please try again in 2 minutes, 30 seconds.');

      // a minute later, in steps, so a timer of any length would have run
      for (let second = 0; second < 60; second += 1) {
        jest.advanceTimersByTime(1000);
      }

      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(find(root, '.text').textContent?.trim()).toBe(before);
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});

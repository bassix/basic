import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { Spinner } from './spinner';

@Component({ imports: [Spinner], template: `<bx-spinner [label]="label()" size="lg" />` })
class Host {
  public readonly label = signal<string | undefined>(undefined);
}

async function render(): Promise<{ host: Host; root: HTMLElement; update: () => Promise<void> }> {
  TestBed.configureTestingModule({ providers: provideCoreTexts() });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  fixture.detectChanges();

  return {
    host: fixture.componentInstance,
    root: fixture.nativeElement as HTMLElement,
    update: async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    },
  };
}

describe('Spinner', () => {
  it('is busy and says "Loading" in a status, while the icon is hidden from screen readers', async () => {
    const { root } = await render();

    expect(find(root, 'bx-spinner').getAttribute('aria-busy')).toBe('true');
    expect(find(root, '[role="status"]').textContent).toBe('Loading');
    expect(find(root, 'svg').getAttribute('aria-hidden')).toBe('true');
  });

  it('says what is loading when it has a label', async () => {
    const { host, root, update } = await render();

    host.label.set('Loading messages');
    await update();

    expect(find(root, '[role="status"]').textContent).toBe('Loading messages');
  });

  it('says "Loading" in the active language', async () => {
    const { root, update } = await render();

    await useLanguage('de');
    await update();

    expect(find(root, '[role="status"]').textContent).toBe('Wird geladen');
  });

  it('turns with the shared animation class, which the global stylesheet switches off for reduced motion', async () => {
    const { root } = await render();

    expect(find(root, 'bx-icon').classList.contains('bx-spin')).toBe(true);
    expect(find(root, 'bx-spinner').getAttribute('data-size')).toBe('lg');
  });
});

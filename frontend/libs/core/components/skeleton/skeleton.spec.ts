import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { Skeleton, type SkeletonHeight, type SkeletonShape } from './skeleton';

@Component({
  imports: [Skeleton],
  template: `<bx-skeleton [shape]="shape()" [lines]="lines()" [height]="height()" />`,
})
class Host {
  public readonly shape = signal<SkeletonShape>('text');
  public readonly lines = signal(3);
  public readonly height = signal<SkeletonHeight>('default');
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

describe('Skeleton', () => {
  it('is busy, hides its shapes from screen readers and says "Loading content" once', async () => {
    const { root } = await render();

    expect(find(root, 'bx-skeleton').getAttribute('aria-busy')).toBe('true');
    expect(find(root, '.shapes').getAttribute('aria-hidden')).toBe('true');
    expect(root.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(find(root, '[role="status"]').textContent).toBe('Loading content');
  });

  it('draws the number of text lines that is asked for, at least one', async () => {
    const { host, root, update } = await render();

    expect(root.querySelectorAll('.shape')).toHaveLength(3);

    host.lines.set(5);
    await update();
    expect(root.querySelectorAll('.shape')).toHaveLength(5);

    host.lines.set(0);
    await update();
    expect(root.querySelectorAll('.shape')).toHaveLength(1);
  });

  it('draws one shape for a block and for a circle, whatever the number of lines', async () => {
    const { host, root, update } = await render();

    for (const shape of ['block', 'circle'] as const) {
      host.shape.set(shape);
      await update();

      expect(root.querySelectorAll('.shape')).toHaveLength(1);
      expect(find(root, 'bx-skeleton').getAttribute('data-shape')).toBe(shape);
    }
  });

  it('marks the height of a block, so a placeholder reserves the room of a control or a button', async () => {
    const { host, root, update } = await render();

    expect(find(root, 'bx-skeleton').getAttribute('data-height')).toBe('default');

    for (const height of ['control', 'action'] as const) {
      host.height.set(height);
      await update();

      expect(find(root, 'bx-skeleton').getAttribute('data-height')).toBe(height);
    }
  });
});

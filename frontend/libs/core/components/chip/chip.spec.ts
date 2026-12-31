import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { Chip } from './chip';

@Component({
  imports: [Chip],
  template: `<bx-chip [label]="label()" [removable]="removable()" [href]="href()" [count]="count()" [current]="current()" [wrap]="wrap()" (removed)="removed.set(removed() + 1)" />`,
})
class Host {
  public readonly href = signal<string | null>(null);
  public readonly count = signal<number | null>(null);
  public readonly wrap = signal(false);
  public readonly current = signal(false);
  public readonly label = signal('Red');
  public readonly removable = signal(false);
  public readonly removed = signal(0);
}

async function render(): Promise<{ host: Host; root: HTMLElement; update: () => Promise<void> }> {
  TestBed.configureTestingModule({ providers: [provideRouter([]), ...provideCoreTexts()] });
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

describe('Chip', () => {
  it('keeps the topic destination and accessible text with the large tinted and tag options', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideCoreTexts()] });
    await useLanguage();
    const fixture = TestBed.createComponent(Chip);
    for (const [key, value] of Object.entries({
      label: 'Topic',
      href: '/en/news',
      size: 'lg',
      currentStyle: 'tinted',
      current: true,
    }))
      fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.getAttribute('data-size')).toBe('lg');
    expect(root.getAttribute('data-current-style')).toBe('tinted');
    expect(find(root, 'a').getAttribute('href')).toBe('/en/news');
    expect(find(root, 'a').getAttribute('aria-current')).toBe('page');
    fixture.componentRef.setInput('variant', 'tag');
    fixture.detectChanges();
    expect(root.getAttribute('data-variant')).toBe('tag');
    expect(find(root, '.label').textContent).toBe('Topic');
  });
  it('renders a real topic link, names its count and marks only the current page', async () => {
    const { host, root, update } = await render();
    host.href.set('/en/blog/tag/red');
    host.count.set(1200);
    host.current.set(true);
    await update();
    expect(find(root, 'a').getAttribute('href')).toBe('/en/blog/tag/red');
    expect(find(root, 'a').getAttribute('aria-label')).toBe('Red, posts: 1200');
    expect(find(root, 'a').getAttribute('aria-current')).toBe('page');
    expect(find(root, '.count').getAttribute('aria-hidden')).toBe('true');
    host.count.set(0);
    await update();
    expect(find(root, '.count').textContent).toBe('0');
    expect(find(root, 'a').getAttribute('aria-label')).toBe('Red, posts: 0');
    host.current.set(false);
    host.count.set(null);
    await update();
    expect(find(root, 'a').hasAttribute('aria-current')).toBe(false);
    expect(find(root, 'a').hasAttribute('aria-label')).toBe(false);
    expect(root.querySelector('.count')).toBeNull();
  });

  it('shows its label and, without removable, is plain text with no control', async () => {
    const { root } = await render();

    expect(find(root, '.label').textContent).toBe('Red');
    expect(root.querySelector('button')).toBeNull();
  });

  it('has a real remove button named after the chip, and emits removed when pressed', async () => {
    const { host, root, update } = await render();

    host.removable.set(true);
    await update();
    const button = find<HTMLButtonElement>(root, 'button');

    expect(button.type).toBe('button');
    expect(button.getAttribute('aria-label')).toBe('Remove Red');
    button.click();
    expect(host.removed()).toBe(1);
  });

  it('switches between a linked and a removable chip without emitting a removal until the button is pressed', async () => {
    const { host, root, update } = await render();

    host.removable.set(true);
    host.href.set('/en/blog/tag/red');
    await update();

    expect(find(root, 'a').getAttribute('href')).toBe('/en/blog/tag/red');
    expect(root.querySelector('button')).toBeNull();
    expect(host.removed()).toBe(0);

    host.href.set(null);
    await update();

    expect(root.querySelector('a')).toBeNull();
    expect(find(root, 'button').getAttribute('aria-label')).toBe('Remove Red');
    expect(host.removed()).toBe(0);

    find<HTMLButtonElement>(root, 'button').click();
    expect(host.removed()).toBe(1);

    host.href.set('/en/blog/tag/red');
    await update();

    expect(root.querySelector('button')).toBeNull();
    expect(host.removed()).toBe(1);
  });

  it('follows the label in the name of the remove button', async () => {
    const { host, root, update } = await render();

    host.removable.set(true);
    const label = 'A long label '.repeat(8);
    host.label.set(label);
    await update();

    expect(find(root, 'button').getAttribute('aria-label')).toBe(`Remove ${label}`);
    expect(find(root, '.label').getAttribute('title')).toBe(label);
    expect(find(root, '.label').textContent).toBe(label);
  });
});

it('opts a long use label into wrapping without truncation while other chips retain their default', async () => {
  const { host, root, update } = await render();
  expect(root.querySelector('bx-chip')?.hasAttribute('data-wrap')).toBe(false);
  host.wrap.set(true);
  host.label.set('Used on 200 pages');
  await update();
  expect(root.querySelector('bx-chip')?.hasAttribute('data-wrap')).toBe(true);
  expect(root.querySelector('.label')?.textContent).toBe('Used on 200 pages');
});

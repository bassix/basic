import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BlockRegistry, Blocks, type PublicBlock } from '@basic/components';

import { find } from '../../../core/testing/dom';
import { provideCoreTexts, useLanguage } from '../../../core/testing/texts';
import { projectBlockProviders } from '../index';

@Component({
  imports: [Blocks],
  template: `<bx-blocks [blocks]="blocks" />`,
})
class Host {
  public blocks: readonly PublicBlock[] = [];
}

const photo = {
  alt: 'A picture',
  variants: [{ url: '/media/a/480.jpg', width: 480, height: 320, mime: 'image/jpeg' }],
};

async function render(fields: Record<string, unknown>, variant = 'light'): Promise<HTMLElement> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts(), ...projectBlockProviders] });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  fixture.componentInstance.blocks = [{ id: 'demo-1', type: 'x-demo', variant, fields }];
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();

  return fixture.nativeElement as HTMLElement;
}

describe('x-demo, the example project block', () => {
  it('registers the example as a loader, keeping its component out of the initial bundle', async () => {
    TestBed.configureTestingModule({ providers: projectBlockProviders });
    const registry = TestBed.inject(BlockRegistry);

    expect(registry.component('x-demo')).toBeNull();
    const component = await registry.resolve('x-demo');
    expect(component).not.toBeNull();
    expect(registry.component('x-demo')).toBe(component);
  });

  it('is registered by the project providers and renders heading, intro and cards', async () => {
    const root = await render(
      {
        heading: 'Our work',
        intro: { html: '<p>Intro text</p>' },
        more: null,
        cards: [
          { title: 'First', href: '/en/first', photo },
          { title: 'Second', href: null, photo: null },
        ],
      },
      'dark',
    );

    expect(find(root, 'bx-demo-block h2').textContent?.trim()).toBe('Our work');
    expect(find(root, 'bx-demo-block').dataset['variant']).toBe('dark');
    expect(find(root, 'bx-demo-block bx-rich-text').textContent).toContain('Intro text');
    expect(Array.from(root.querySelectorAll('.cards h3'), h3 => h3.textContent?.trim())).toEqual([
      'First',
      'Second',
    ]);
    expect(find(root, '.cards a').getAttribute('href')).toBe('/en/first');
    expect(root.querySelectorAll('.cards a')).toHaveLength(1);
    expect(find(root, '.cards img').getAttribute('alt')).toBe('A picture');
  });

  it('renders the authored rotation and ticker only when requested', async () => {
    const root = await render({ heading: 'From idea to website', motion: 'rotate' });
    expect(root.querySelector('bx-motion svg [bxMotionPart="wheel"]')).not.toBeNull();
    expect(root.querySelectorAll('bx-motion')).toHaveLength(1);
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.blocks = [
      { id: 'ticker', type: 'x-demo', fields: { heading: 'Plan clearly.', motion: 'ticker' } },
    ];
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[bxMotionPart="line"] > h2')
        ?.textContent,
    ).toBe('Plan clearly.');
    expect((fixture.nativeElement as HTMLElement).querySelector('[tabindex="0"]')).toBeNull();
    // The words run through the corner of the scene, so the pause sign has a strip below them.
    expect(
      (fixture.nativeElement as HTMLElement)
        .querySelector('bx-motion')
        ?.getAttribute('data-motion-control-mode'),
    ).toBe('strip');
  });

  it('paints known categories with generated pairs and leaves unknown categories neutral', async () => {
    const root = await render({
      heading: 'Services',
      categories: [{ name: 'webdesign' }, { name: 'unknown' }],
      cards: [
        { title: 'Design', categoryLabel: 'Web design', category: 'webdesign' },
        { title: 'Other', categoryLabel: 'Other', category: 'unknown' },
      ],
    });
    const labels = root.querySelectorAll<HTMLElement>('.category');
    expect(labels[0]?.style.backgroundColor).toBe('var(--bx-demo-category-background)');
    expect(labels[0]?.style.getPropertyValue('--bx-demo-category-background')).toContain(
      'light-dark(',
    );
    expect(labels[0]?.style.color).toBe('var(--bx-demo-category-text)');
    expect(labels[0]?.style.getPropertyValue('--bx-demo-category-text')).toContain('light-dark(');
    expect(labels[1]?.getAttribute('style')).toBeNull();
  });

  it('never renders a stored unsafe link', async () => {
    const root = await render({
      heading: 'H',
      more: 'javascript:alert(1)',
      cards: [{ title: 'T', href: '//evil.example', photo: null }],
    });

    expect(root.querySelector('a')).toBeNull();
  });

  it('sets rel on a mixed-case HTTPS link of the heading and of a card, and not on a local one', async () => {
    const root = await render({
      heading: 'Our work',
      intro: null,
      more: 'HTTPS://outside.example/more',
      cards: [
        { title: 'Out', href: 'hTTps://outside.example/c', photo },
        { title: 'In', href: '/en/first', photo },
      ],
    });
    const rels = Array.from(root.querySelectorAll('bx-demo-block a')).map(a =>
      a.getAttribute('rel'),
    );

    expect(rels).toEqual(['noopener noreferrer', 'noopener noreferrer', null]);
  });
});

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';

import { HeroSection } from './hero-section';

@Component({
  imports: [HeroSection],
  template: `<bx-hero-section [level]="level" [headingLabel]="label">
    <span heading>Maximiliano1</span>
    <span text>A line below</span>
    <button actions type="button">Go</button>
    <i media>Picture</i>
    <i background>Photo</i>
  </bx-hero-section>`,
})
class Filled {
  public level: 1 | 2 | 3 = 1;
  public label: string | undefined;
}

@Component({
  imports: [HeroSection],
  template: `<bx-hero-section><span heading>Ada</span></bx-hero-section>`,
})
class HeadingOnly {}

@Component({
  imports: [HeroSection],
  template: `<bx-hero-section [checklist]="items">
    <span badge>New</span>
    <span eyebrow>Windows</span>
    <span heading>Ada</span>
  </bx-hero-section>`,
})
class Designed {
  public items = [{ label: 'Free quote' }, { label: 'Fitted in a day', icon: 'shield' as const }];
}

describe('HeroSection', () => {
  it('puts each projected element in its slot and names the section by its heading level', async () => {
    const fixture = TestBed.createComponent(Filled);

    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(find(root, '.heading').textContent.trim()).toBe('Maximiliano1');
    expect(find(root, '.heading').tagName).toBe('H1');
    expect(find(root, '.text').textContent).toBe('A line below');
    expect(find(root, '.actions button').textContent).toBe('Go');
    expect(find(root, '.media').textContent).toBe('Picture');
    expect(find(root, '.backdrop').textContent).toBe('Photo');
  });

  it('names the heading itself when it holds more than text', async () => {
    const fixture = TestBed.createComponent(Filled);

    fixture.componentInstance.label = 'Hello, Ada';
    await fixture.whenStable();
    fixture.changeDetectorRef.detectChanges();

    expect(find(fixture.nativeElement as HTMLElement, '.heading').getAttribute('aria-label')).toBe(
      'Hello, Ada',
    );
  });

  it.each([
    [1, 'H1'],
    [2, 'H2'],
    [3, 'H3'],
  ] as const)(
    'renders level %i as a real %s element with the projected heading inside',
    async (level, tag) => {
      const fixture = TestBed.createComponent(Filled);

      fixture.componentInstance.level = level;
      await fixture.whenStable();
      fixture.changeDetectorRef.detectChanges();
      const root = fixture.nativeElement as HTMLElement;

      expect(root.querySelectorAll('h1, h2, h3, [role=heading]')).toHaveLength(1);
      expect(find(root, '.heading').tagName).toBe(tag);
      expect(find(root, '.heading').hasAttribute('aria-level')).toBe(false);
      expect(find(root, '.heading').textContent.trim()).toBe('Maximiliano1');
    },
  );

  it('adds no aria-label while there is no label', async () => {
    const fixture = TestBed.createComponent(Filled);

    await fixture.whenStable();

    expect(find(fixture.nativeElement as HTMLElement, '.heading').hasAttribute('aria-label')).toBe(
      false,
    );
  });

  it('leaves the slots without content empty, so they can take no space', async () => {
    const fixture = TestBed.createComponent(HeadingOnly);

    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    for (const slot of ['.text', '.actions', '.media']) {
      expect({ slot, empty: find(root, slot).childNodes.length }).toEqual({ slot, empty: 0 });
    }
  });

  it('puts the badge and the eyebrow above the heading and lists the checklist with an icon per line', async () => {
    const fixture = TestBed.createComponent(Designed);

    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(find(root, '.badge').textContent).toBe('New');
    expect(find(root, '.eyebrow').textContent).toBe('Windows');
    expect(root.innerHTML.indexOf('class="eyebrow"')).toBeLessThan(root.innerHTML.indexOf('<h1'));
    expect(
      Array.from(root.querySelectorAll('.checklist li')).map(li => li.textContent.trim()),
    ).toEqual(['Free quote', 'Fitted in a day']);
    expect(root.querySelectorAll('.checklist bx-icon')).toHaveLength(2);
  });

  it('renders no checklist and empty new slots by default', async () => {
    const fixture = TestBed.createComponent(HeadingOnly);

    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('.checklist')).toBeNull();
    for (const slot of ['.badge', '.eyebrow']) {
      expect({ slot, empty: find(root, slot).childNodes.length }).toEqual({ slot, empty: 0 });
    }
  });
});

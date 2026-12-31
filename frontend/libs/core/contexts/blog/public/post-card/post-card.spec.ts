import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { type PublicPostTag } from '@basic/contexts/blog/api';
import { PostCard } from '@basic/contexts/blog/public';

import { find } from '../../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

@Component({
  imports: [PostCard],
  template: `<bx-post-card heading="A useful guide" href="/en/blog/guide" excerpt="A short introduction"
    publishedAt="2026-12-02T12:00:00Z" [tags]="tags" currentTopic="z" [surface]="surface()"
    [padding]="padding()" [excerptTone]="excerptTone()" [dateStyle]="dateStyle()" />`,
})
class Host {
  public readonly tags: readonly PublicPostTag[] = [
    { id: 'a', name: 'Apple', slug: 'apple', href: '/en/blog/tag/apple' },
    { id: 'b', name: 'Birch', slug: 'birch', href: '/en/blog/tag/birch' },
    { id: 'c', name: 'Cedar', slug: 'cedar', href: '/en/blog/tag/cedar' },
    { id: 'z', name: 'Zebra', slug: 'zebra', href: '/en/blog/tag/zebra' },
  ];
  public readonly dateStyle = signal<'default' | 'mono-accent'>('default');
  public readonly surface = signal<'default' | 'filled'>('default');
  public readonly padding = signal<'default' | 'spacious'>('default');
  public readonly excerptTone = signal<'default' | 'secondary'>('default');
}

describe('public PostCard', () => {
  it('keeps the title and topic targets separate and prioritises the selected topic within three visible links', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideCoreTexts()] });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const card = find(root, '[role="article"]');
    expect(find(card, 'h2 a').getAttribute('href')).toBe('/en/blog/guide');
    expect(find(card, 'p').textContent).toBe('A short introduction');
    expect(find(card, 'time').getAttribute('datetime')).toBe('2026-12-02T12:00:00Z');
    expect(find(card, 'time').textContent).toBe('02/12/2026');
    expect(
      Array.from(card.querySelectorAll('bx-chip .label'), chip => chip.textContent?.trim()),
    ).toEqual(['Zebra', 'Apple', 'Birch']);
    expect(find(card, '.more-topics .sr-only').textContent).toBe('and 1 more topic');
    expect(card.querySelector('a a')).toBeNull();
    expect(find(card, '.image-placeholder').getAttribute('aria-hidden')).toBe('true');

    expect(card.getAttribute('data-surface')).toBeNull();
    expect(card.getAttribute('data-padding')).toBeNull();
    expect(card.getAttribute('data-excerpt')).toBeNull();
    fixture.componentInstance.dateStyle.set('mono-accent');
    fixture.componentInstance.surface.set('filled');
    fixture.componentInstance.padding.set('spacious');
    fixture.componentInstance.excerptTone.set('secondary');
    fixture.detectChanges();
    expect(card.getAttribute('data-date-style')).toBe('mono-accent');
    expect(card.getAttribute('data-surface')).toBe('filled');
    expect(card.getAttribute('data-padding')).toBe('spacious');
    expect(card.getAttribute('data-excerpt')).toBe('secondary');
  });
});

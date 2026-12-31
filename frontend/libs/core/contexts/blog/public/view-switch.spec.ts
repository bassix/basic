import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { LISTING_VIEW_KEY, ListingViewPreference } from './listing-view';
import { ViewSwitch } from './view-switch';

async function render(value: 'grid' | 'list'): Promise<ComponentFixture<ViewSwitch>> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage();
  const fixture = TestBed.createComponent(ViewSwitch);

  fixture.componentRef.setInput('value', value);
  fixture.detectChanges();
  await fixture.whenStable();

  return fixture;
}

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-listing');
});

describe('ViewSwitch', () => {
  it('shows the active layout as pressed and reports a choice', async () => {
    const fixture = await render('grid');
    fixture.componentRef.setInput('variant', 'separate');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.getAttribute('data-variant')).toBe('separate');
    const [list, grid] = Array.from(root.querySelectorAll('button'));
    const seen: string[] = [];

    fixture.componentInstance.changed.subscribe(view => seen.push(view));
    expect(list?.getAttribute('aria-pressed')).toBe('false');
    expect(grid?.getAttribute('aria-pressed')).toBe('true');
    expect(list?.getAttribute('aria-label')).toBe('List view');
    list?.click();
    expect(seen).toEqual(['list']);
  });
});

describe('ListingViewPreference', () => {
  it('has no choice until the visitor makes one, then remembers it in storage and on the root element', () => {
    const preference = TestBed.inject(ListingViewPreference);

    expect(preference.choice()).toBeNull();
    preference.set('list');
    expect(preference.choice()).toBe('list');
    expect(localStorage.getItem(LISTING_VIEW_KEY)).toBe('list');
    expect(document.documentElement.getAttribute('data-listing')).toBe('list');
  });

  it('reads a remembered choice after rendering and ignores an unknown value', async () => {
    localStorage.setItem(LISTING_VIEW_KEY, 'list');
    const fixture = await render('grid');
    const preference = TestBed.inject(ListingViewPreference);

    await fixture.whenStable();
    expect(preference.choice()).toBe('list');
  });

  it('ignores an unknown stored value', async () => {
    localStorage.setItem(LISTING_VIEW_KEY, 'masonry');
    const fixture = await render('grid');

    await fixture.whenStable();
    expect(TestBed.inject(ListingViewPreference).choice()).toBeNull();
  });

  it('keeps the choice for the visit when storage is blocked', () => {
    const blocked = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const preference = TestBed.inject(ListingViewPreference);

    preference.set('list');
    expect(preference.choice()).toBe('list');
    blocked.mockRestore();
  });
});

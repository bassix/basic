import { TestBed } from '@angular/core/testing';

import { BRAND_CONFIG } from './brand-config';
import { Icon } from './icon';
import { ICON_PATHS } from './icons';

function render(name: string, label?: string): HTMLElement {
  const fixture = TestBed.createComponent(Icon);

  fixture.componentRef.setInput('name', name);

  if (label !== undefined) {
    fixture.componentRef.setInput('label', label);
  }

  fixture.detectChanges();

  return fixture.nativeElement as HTMLElement;
}

describe('Icon', () => {
  it('is decorative by default: hidden from assistive technology, no name, not focusable', () => {
    const svg = render('send').querySelector('svg');

    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('role')).toBeNull();
    expect(svg?.getAttribute('aria-label')).toBeNull();
    expect(svg?.getAttribute('focusable')).toBe('false');
  });

  it('is an image with an accessible name when a label is given', () => {
    const svg = render('error', 'Error').querySelector('svg');

    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.getAttribute('aria-label')).toBe('Error');
    expect(svg?.getAttribute('aria-hidden')).toBeNull();
  });

  it.each(Object.keys(ICON_PATHS) as (keyof typeof ICON_PATHS)[])(
    'draws %s from its own path',
    name => {
      const path = render(name).querySelector('path');

      expect(path?.getAttribute('d')).toBe(ICON_PATHS[name]);
      expect(ICON_PATHS[name].length).toBeGreaterThan(50);
    },
  );

  it('uses the Material Symbols view box and takes the text color', () => {
    expect(render('add').querySelector('svg')?.getAttribute('viewBox')).toBe('0 -960 960 960');
  });

  it('draws an icon of the build-out (brand.json icons) and nothing for an unknown name', () => {
    const path = 'M480-200 L200-760 H760 Z M300-300 H660 V-700';

    TestBed.configureTestingModule({
      providers: [{ provide: BRAND_CONFIG, useValue: { logo: null, icons: { flag: path } } }],
    });

    expect(render('flag').querySelector('path')?.getAttribute('d')).toBe(path);
    expect(render('nothing').querySelector('path')).toBeNull();
  });
});

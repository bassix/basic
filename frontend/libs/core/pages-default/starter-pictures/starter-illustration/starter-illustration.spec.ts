import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TestBed } from '@angular/core/testing';
import { ThemeService } from '@basic/components';

import { SIZES, StarterIllustration } from './starter-illustration';

const ASSETS = join(__dirname, '../../../../../apps/public/public');

/** Width and height from the extended header of a WebP file. */
function measures(file: string): readonly number[] {
  const bytes = readFileSync(join(ASSETS, 'assets/starter', file));
  expect(bytes.toString('latin1', 12, 16)).toBe('VP8X');
  return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
}

describe('StarterIllustration', () => {
  function render(choice: 'system' | 'dark' | 'light'): HTMLElement {
    const theme = { choice: () => choice, scheme: () => (choice === 'dark' ? 'dark' : 'light') };
    TestBed.configureTestingModule({ providers: [{ provide: ThemeService, useValue: theme }] });
    const fixture = TestBed.createComponent(StarterIllustration);
    fixture.componentRef.setInput('name', 'workshop');
    fixture.componentRef.setInput('alt', 'A sketch becomes a page.');
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('lets the browser choose the file while the visitor follows the system', () => {
    const root = render('system');

    expect(root.querySelector('source')?.getAttribute('media')).toBe(
      '(prefers-color-scheme: dark)',
    );
    expect(root.querySelector('source')?.getAttribute('srcset')).toBe(
      '/assets/starter/workshop-dark.webp',
    );
    expect(root.querySelector('img')?.getAttribute('src')).toBe(
      '/assets/starter/workshop-light.webp',
    );
  });

  it('shows the chosen scheme, loads late and keeps its place', () => {
    const root = render('dark');
    const img = root.querySelector('img');

    expect(root.querySelector('source')).toBeNull();
    expect(img?.getAttribute('src')).toBe('/assets/starter/workshop-dark.webp');
    expect(img?.getAttribute('loading')).toBe('lazy');
    expect([img?.getAttribute('width'), img?.getAttribute('height')]).toEqual(['1222', '530']);
    expect(img?.getAttribute('alt')).toBe('A sketch becomes a page.');
  });

  it.each(Object.entries(SIZES))('has both files of %s in the size it reserves', (name, size) => {
    // a build-out has no pictures of the presentation
    if (existsSync(join(ASSETS, '../../../../.starter.lock'))) return;
    expect(measures(`${name}-light.webp`)).toEqual(size);
    expect(measures(`${name}-dark.webp`)).toEqual(size);
  });
});

import { type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';

import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { StyleguideShapes } from './shapes/styleguide-shapes';
import { STYLEGUIDE_DATA } from './styleguide-data';
import { STYLEGUIDE_SCOPE } from './styleguide-texts';
import { StyleguideTypeScale } from './type-scale/styleguide-type-scale';

const original = { ...STYLEGUIDE_DATA };

afterEach(() => {
  Object.assign(STYLEGUIDE_DATA, original);
  for (const key of ['blur', 'effects', 'headingAccent'] as const) {
    if (original[key] === undefined) delete STYLEGUIDE_DATA[key];
  }
});

async function render(component: Type<unknown>): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideCoreTexts(), provideTranslocoScope(STYLEGUIDE_SCOPE)],
  });
  await useLanguage('en');
  const fixture = TestBed.createComponent(component);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

it('shows configured depth groups within the existing basics sections', async () => {
  STYLEGUIDE_DATA.blur = { small: 4 };
  STYLEGUIDE_DATA.effects = { dropShadows: true };
  STYLEGUIDE_DATA.elevation = { ...original.elevation, '1': '0 1px 4px 0 currentcolor' };
  STYLEGUIDE_DATA.texture = {
    ...original.texture,
    bandDark: { glow: { primary: 0.1, secondary: 0.08 }, grid: { opacity: 0.03, size: 24 } },
  };
  STYLEGUIDE_DATA.glass = { ...original.glass, bandDark: { alpha: 0.06, blur: 'small' } };
  STYLEGUIDE_DATA.headingAccent = { roles: ['cat-1', 'cat-2'], backgrounds: ['band-dark'] };
  const root = await render(StyleguideShapes);
  const labels = [...root.querySelectorAll('li code')].map(code => code.textContent);
  expect(labels).toContain('shadow-1');
  expect(labels).toContain('drop-shadow-1');
  expect(labels).toContain('blur-small / backdrop-blur-small');
  const shadow = root.querySelector<HTMLElement>('[data-token="1"]');
  expect(shadow?.style.boxShadow).toBe('0 1px 4px 0 currentcolor');
  const blur = root.querySelector<HTMLElement>('.box:not(.radius):not(.elevation)');
  expect(blur?.style.filter).toBe('blur(4px)');
  expect(root.querySelectorAll('tbody')[1]?.textContent).toContain('texture.bandDark.glow.primary');
  expect(root.textContent).toContain('glass.bandDark');
  expect(root.textContent).toContain('cat-1 / cat-2');
  expect(root.querySelectorAll('bx-styleguide-section')).toHaveLength(3);
});

it('omits optional depth rows and keeps the existing sections when the project declares none', async () => {
  delete STYLEGUIDE_DATA.blur;
  delete STYLEGUIDE_DATA.effects;
  delete STYLEGUIDE_DATA.headingAccent;
  STYLEGUIDE_DATA.texture = { ...original.texture };
  delete STYLEGUIDE_DATA.texture.bandDark;
  STYLEGUIDE_DATA.glass = { alpha: original.glass.alpha };
  const root = await render(StyleguideShapes);
  expect(root.textContent).not.toContain('backdrop-blur-');
  expect(root.textContent).not.toContain('texture.bandDark');
  expect(root.textContent).not.toContain('headingAccent.roles');
  expect(root.querySelectorAll('bx-styleguide-section')).toHaveLength(3);
});

it('renders each optional type role with its configured family, phone size and line height', async () => {
  STYLEGUIDE_DATA.type = [
    {
      name: 'reading',
      family: 'body',
      size: '1.1875rem',
      mobileSize: '1.0625rem',
      lineHeight: '1.7',
      weight: '400',
      letterSpacing: '0em',
    },
  ];
  const root = await render(StyleguideTypeScale);
  const sample = root.querySelector<HTMLElement>('.sample:not(.mobile)');
  const mobile = root.querySelector<HTMLElement>('.sample.mobile');
  expect(sample?.getAttribute('data-style')).toBe('reading');
  expect(sample?.style.fontSize).toBe('1.1875rem');
  expect(mobile?.style.fontSize).toBe('1.0625rem');
  expect(sample?.style.lineHeight).toBe('1.7');
  expect(sample?.style.fontFamily).toBe('var(--bx-font-body)');
});

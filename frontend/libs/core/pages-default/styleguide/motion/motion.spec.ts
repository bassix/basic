import { TestBed } from '@angular/core/testing';
import { provideTranslocoScope } from '@jsverse/transloco';

import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideMotion } from './motion';

it('keeps the examples of every control and look beside the six shared scenes', async () => {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), provideTranslocoScope(STYLEGUIDE_SCOPE)],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(StyleguideMotion);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  expect(root.querySelectorAll('bx-motion-examples bx-motion')).toHaveLength(12);
  expect(
    root.querySelector('bx-motion-examples .viewport, bx-motion-examples [tabindex="0"]'),
  ).toBeNull();
  expect(root.querySelectorAll('bx-motion-pause')).toHaveLength(0);
  // Moving words fill the scene to its corner, so the ticker has a strip for its sign (light and dark).
  expect(
    [
      ...root.querySelectorAll('bx-motion-examples bx-motion[data-motion-control-mode="strip"]'),
    ].map(scene => scene.querySelector('[bxMotionPart]')?.getAttribute('bxMotionPart')),
  ).toEqual(['ticker', 'ticker']);
  expect(
    root.querySelectorAll(
      '[data-motion-example="page"] bx-motion[data-motion-control-mode="page"]',
    ),
  ).toHaveLength(2);
  expect(
    [...root.querySelectorAll('[data-motion-looks]')].map(stage => [
      stage.getAttribute('data-motion-looks'),
      stage.querySelectorAll('figure .sign[aria-hidden="true"] svg').length,
    ]),
  ).toEqual([
    ['quiet-light', 3],
    ['quiet-dark', 3],
    ['boxed-light', 3],
    ['boxed-dark', 3],
  ]);
  // Pictures of the sign: nothing to press or to reach with Tab, and a live control is only where something moves.
  expect(root.querySelector('bx-motion-looks :is(button, a, input, [tabindex])')).toBeNull();
  expect(root.querySelector('[data-motion-control]')).toBeNull();
  const tabs = root.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  for (const [index, option] of ['placed', 'overlay', 'backdrop', 'stagger'].entries()) {
    const tab = tabs[index + 1];
    if (!tab) throw new Error('Missing motion option tab');
    tab.click();
    await settle(fixture);
    expect(root.querySelectorAll('bx-motion-pause')).toHaveLength(option === 'placed' ? 1 : 0);
    const example = root.querySelector(`[data-motion-example="${option}"]`);
    expect(example?.querySelectorAll('bx-motion')).toHaveLength(2);
    expect(example?.querySelector('bx-motion')?.getAttribute('data-motion-control-mode')).toBe(
      option === 'placed' ? 'none' : option === 'stagger' ? 'strip' : 'overlay',
    );
    if (option === 'backdrop') {
      expect(example?.querySelectorAll('bx-motion.backdrop[role="presentation"]')).toHaveLength(2);
    }
    if (option === 'stagger') {
      expect(example?.querySelectorAll('[bxMotionPart="pulse"]')).toHaveLength(8);
    }
  }
});

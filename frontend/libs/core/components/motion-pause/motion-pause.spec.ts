import { TestBed } from '@angular/core/testing';

import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { MotionState } from '../motion/motion-state';

import { MotionPause } from './motion-pause';

it('registers for its mounted lifetime and keeps a stable target when still preferences remove the button', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage();
  const state = TestBed.inject(MotionState);
  const fixture = TestBed.createComponent(MotionPause);
  const host = fixture.nativeElement as HTMLElement;
  await settle(fixture);
  expect(state.pageControls()).toBe(1);
  expect(host.querySelector('button')).toBeNull();
  state.available.set(true);
  await settle(fixture);
  expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('Pause animations');
  expect(host.querySelector('bx-button')).toBeNull();
  fixture.componentRef.setInput('look', 'boxed');
  await settle(fixture);
  expect(host.querySelector('bx-button')?.getAttribute('data-variant')).toBe('secondary');
  state.available.set(false);
  await settle(fixture);
  expect(host.querySelector('button')).toBeNull();
  expect(host.getAttribute('tabindex')).toBe('-1');
  fixture.destroy();
  expect(state.pageControls()).toBe(0);
});

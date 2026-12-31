import {
  ChangeDetectionStrategy,
  Component,
  ErrorHandler,
  isDevMode,
  PLATFORM_ID,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { find, frame } from '../../testing/dom';
import { FakeIntersectionObserver } from '../../testing/intersection-observer';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { MotionPause } from '../motion-pause/motion-pause';

import { Motion } from './motion';
import { motionParts } from './motion-part';
import { playMotion } from './motion-runtime';
import { MOTION_LIMITS, type MotionScore, motionScore } from './motion-score';
import { MotionState, registerMotionScene } from './motion-state';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Motion, MotionPause],
  template: `<bx-motion id="first" [score]="score" label="First"><span bxMotionPart="wheel">Complete content</span></bx-motion>
    <bx-motion id="second" [score]="score" label="Second"><span bxMotionPart="wheel">Second content</span></bx-motion>`,
})
class Example {
  public score: MotionScore = motionScore({ wheel: { kind: 'rotate', period: 36 } });
}

interface FakeAnimation {
  playState: string;
  currentTime: number;
  play: jest.Mock;
  pause: jest.Mock;
  cancel: jest.Mock;
  effect: { getKeyframes: () => Keyframe[] };
}
let animate: jest.Mock<FakeAnimation, [Keyframe[]]>;
const animations: FakeAnimation[] = [];
const preferences = new Map<string, MediaQueryList>();
let restoreObserver: () => void;
const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
const originalBounds = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect');

function animationAt(index: number): FakeAnimation {
  const animation = animations[index];
  if (!animation) throw new Error(`Missing animation ${index}`);
  return animation;
}

function preference(query: string, matches: boolean): void {
  const media = preferences.get(query);
  if (!media) throw new Error(`Missing query ${query}`);
  Object.defineProperty(media, 'matches', { configurable: true, value: matches });
  media.dispatchEvent(new Event('change'));
}

beforeEach(() => {
  restoreObserver = FakeIntersectionObserver.install();
  animations.length = 0;
  preferences.clear();
  Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ width: 100, height: 100, left: 0, top: 0 }) as DOMRect,
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => {
      const media = new EventTarget() as MediaQueryList;
      Object.defineProperty(media, 'matches', { configurable: true, value: false });
      preferences.set(query, media);
      return media;
    },
  });
  animate = jest.fn((frames: Keyframe[]) => {
    const animation: FakeAnimation = {
      playState: 'running',
      currentTime: 0,
      play: jest.fn(() => {
        animation.playState = 'running';
      }),
      pause: jest.fn(() => {
        animation.playState = 'paused';
      }),
      cancel: jest.fn(() => {
        animation.playState = 'idle';
      }),
      effect: { getKeyframes: () => frames },
    };
    animations.push(animation);
    return animation;
  });
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
});
afterEach(() => {
  TestBed.resetTestingModule();
  restoreObserver();
  if (originalAnimate) Object.defineProperty(Element.prototype, 'animate', originalAnimate);
  else Reflect.deleteProperty(Element.prototype, 'animate');
  if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia);
  else Reflect.deleteProperty(window, 'matchMedia');
  document.body.replaceChildren();
  jest.restoreAllMocks();
  if (originalBounds)
    Object.defineProperty(Element.prototype, 'getBoundingClientRect', originalBounds);
});

async function render(score?: MotionScore): Promise<{
  fixture: ReturnType<typeof TestBed.createComponent<Example>>;
  root: HTMLElement;
}> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage();
  const fixture = TestBed.createComponent(Example);
  if (score) fixture.componentInstance.score = score;
  const root = fixture.nativeElement as HTMLElement;
  document.body.append(root);
  await settle(fixture);
  return { fixture, root };
}

describe('Motion scene contract', () => {
  it('uses one page control without scene strips, including when declared after scenes', async () => {
    TestBed.overrideComponent(Example, {
      set: {
        template: `<bx-motion id="first" [score]="score" label="First" control="none">
          <span bxMotionPart="wheel">Complete content</span>
        </bx-motion>
        <bx-motion id="second" [score]="score" label="Second">
          <span bxMotionPart="wheel">Second content</span>
        </bx-motion><bx-motion-pause />`,
      },
    });
    const { fixture, root } = await render();
    expect(root.querySelector('.control-strip')).toBeNull();
    FakeIntersectionObserver.created[0]?.report({ first: true, second: true });
    await settle(fixture);
    expect(root.querySelectorAll('button')).toHaveLength(1);
    expect(root.querySelector('bx-motion .controls')).toBeNull();
    const button = find<HTMLButtonElement>(root, 'bx-motion-pause button');
    button.click();
    await settle(fixture);
    expect(animations.map(animation => animation.playState)).toEqual(['paused', 'paused']);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    button.focus();
    preference('(prefers-reduced-motion: reduce)', true);
    await settle(fixture);
    expect(root.querySelector('button')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('bx-motion-pause'));
  });

  it.each([true, false])(
    'keeps an uncontrolled scene still with development mode %s',
    async development => {
      const mode = globalThis as typeof globalThis & { ngDevMode: unknown };
      const previous = mode.ngDevMode;
      const errors = { handleError: jest.fn<void, [Error]>() };
      TestBed.configureTestingModule({ providers: [{ provide: ErrorHandler, useValue: errors }] });
      TestBed.overrideComponent(Example, {
        set: {
          template: `<bx-motion id="production" [score]="score" label="First" control="none">
          <span bxMotionPart="wheel">Complete content</span>
        </bx-motion>`,
        },
      });
      try {
        // Compile the JIT fixture before switching mode: production definitions are not configurable.
        await render();
        const scene = TestBed.createComponent(Example);
        const root = scene.nativeElement as HTMLElement;
        document.body.append(root);
        errors.handleError.mockClear();
        if (!development) mode.ngDevMode = false;
        expect(isDevMode()).toBe(development);
        await settle(scene);
        FakeIntersectionObserver.created[0]?.report({ production: true });
        await settle(scene);
        const host = find(root, 'bx-motion');
        if (development) {
          expect(errors.handleError.mock.calls[0]?.[0].message).toContain(
            'requires a bx-motion-pause',
          );
        } else expect(errors.handleError).not.toHaveBeenCalled();
        expect(animations).toHaveLength(0);
        expect(host.textContent).toContain('Complete content');
        expect(host.querySelector('button')).toBeNull();
        expect(motionParts(host, scene.componentInstance.score, false)).toEqual([
          find(host, '[bxMotionPart]'),
        ]);
      } finally {
        mode.ngDevMode = previous;
      }
    },
  );

  it('keeps the overlay inside its box without a reserved strip', async () => {
    TestBed.overrideComponent(Example, {
      set: {
        template: `<bx-motion id="first" [score]="score" label="Drawing" control="overlay" decorative>
          <svg><g bxMotionPart="wheel" /></svg>
        </bx-motion>`,
      },
    });
    const { fixture, root } = await render();
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    expect(root.querySelector('.control-strip')).toBeNull();
    expect(root.querySelector('#first')?.classList.contains('control-overlay')).toBe(true);
    expect(find(root, 'bx-motion-sign').getAttribute('data-look')).toBe('quiet');
    const button = find<HTMLButtonElement>(root, 'button');
    button.click();
    expect(animationAt(0).playState).toBe('paused');
  });

  it('keeps a reserved strip and the framed button for a scene that asks for them', async () => {
    TestBed.overrideComponent(Example, {
      set: {
        template: `<bx-motion id="first" [score]="score" label="First" control="strip" look="boxed">
          <span bxMotionPart="wheel">Complete content</span>
        </bx-motion>`,
      },
    });
    const { fixture, root } = await render();
    const scene = find(root, '#first');
    expect(scene.classList.contains('control-strip')).toBe(true);
    expect(root.querySelector('button')).toBeNull();
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    expect(find(scene, 'bx-button').getAttribute('data-variant')).toBe('secondary');
    expect(find(scene, 'button').getAttribute('aria-label')).toBe('Pause animations');
    expect(scene.classList.contains('control-strip')).toBe(true);
    // Preferences remove the room through CSS and keep the class the server has rendered.
    for (const query of ['(prefers-reduced-motion: reduce)', '(forced-colors: active)', 'print']) {
      preference(query, true);
      await settle(fixture);
      expect(root.querySelector('button')).toBeNull();
      expect(scene.classList.contains('control-strip')).toBe(true);
      preference(query, false);
      await settle(fixture);
      expect(root.querySelector('button')).not.toBeNull();
      expect(scene.classList.contains('control-strip')).toBe(true);
    }
  });

  it('shows one sign for all scenes and hands it to the scene that is on the screen', async () => {
    const { fixture, root } = await render();
    const signs = (): (string | undefined)[] =>
      [...root.querySelectorAll('[data-motion-control]')].map(
        sign => sign.closest('bx-motion')?.id,
      );
    const report = async (visible: Record<string, boolean>): Promise<void> => {
      FakeIntersectionObserver.created[0]?.report(visible);
      await settle(fixture);
    };
    await report({ first: true, second: true });
    expect(signs()).toEqual(['first']);
    await report({ first: false });
    expect(signs()).toEqual(['second']);
    // Both are on the screen again: the sign does not jump back while its scene is still there.
    await report({ first: true });
    expect(signs()).toEqual(['second']);
    find<HTMLButtonElement>(root, '#second button').focus();
    await report({ second: false });
    expect(signs()).toEqual(['second']);
    // The next Tab leaves the scene, and nothing on the screen has changed.
    find<HTMLButtonElement>(root, '#second button').blur();
    await frame();
    await settle(fixture);
    expect(signs()).toEqual(['first']);
  });

  it('hands the sign on once its place is behind the header, and waits while no other scene has room for it', async () => {
    const { fixture, root } = await render();
    for (const scene of ['first', 'second'])
      find(root, `#${scene} > [data-motion-corner]`).id = `${scene}-corner`;
    const [scenes, corners] = FakeIntersectionObserver.created;
    const carrier = async (): Promise<string | undefined> => {
      await settle(fixture);
      const signs = root.querySelectorAll('[data-motion-control]');
      expect(signs).toHaveLength(1);
      return signs[0]?.closest('bx-motion')?.id;
    };
    scenes?.report({ first: true, second: true });
    corners?.report({ 'first-corner': true, 'second-corner': false });
    expect(await carrier()).toBe('first');
    // Half of the first scene is behind the header, the end of the second is still below the screen.
    corners?.report({ 'first-corner': 0.4 });
    expect(await carrier()).toBe('first');
    corners?.report({ 'second-corner': true });
    expect(await carrier()).toBe('second');
    corners?.report({ 'first-corner': true });
    expect(await carrier()).toBe('second');
    corners?.report({ 'second-corner': false });
    expect(await carrier()).toBe('first');
  });

  it('does not leave the sign behind in a scene where it was clicked with the mouse', async () => {
    const { fixture, root } = await render();
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    const clicked = find<HTMLButtonElement>(root, '#first button');
    clicked.focus();
    clicked.click();
    // A browser gives the button the focus here, but without the ring of the keyboard.
    jest.spyOn(clicked, 'matches').mockImplementation(selector => selector !== ':focus-visible');
    FakeIntersectionObserver.created[0]?.report({ first: false, second: true });
    await settle(fixture);
    expect(root.querySelector('#first [data-motion-control]')).toBeNull();
    expect(find(root, '#second button').getAttribute('aria-pressed')).toBe('true');
    // A focus on the scene would scroll the page back to it.
    expect(document.activeElement).not.toBe(root.querySelector('#first'));
  });

  it('shows no sign on a scene the browser refuses to play', async () => {
    const errors = { handleError: jest.fn<void, [Error]>() };
    TestBed.configureTestingModule({ providers: [{ provide: ErrorHandler, useValue: errors }] });
    const play = animate.getMockImplementation();
    animate.mockImplementation(function (this: Element, frames) {
      if (this.closest('#first') || !play) throw new Error('no animation here');
      return play(frames);
    });
    const { fixture, root } = await render();
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    expect(errors.handleError.mock.calls[0]?.[0].message).toContain('playback refused');
    expect(root.querySelector('[data-motion-control]')).toBeNull();
    expect(find(root, '#first').textContent).toContain('Complete content');

    FakeIntersectionObserver.created[0]?.report({ second: true });
    await settle(fixture);
    expect(root.querySelector('#first [data-motion-control]')).toBeNull();
    expect(root.querySelector('#second [data-motion-control]')).not.toBeNull();
  });

  it('takes the sign from a scene that cannot go on after a pause', async () => {
    const errors = { handleError: jest.fn<void, [Error]>() };
    TestBed.configureTestingModule({ providers: [{ provide: ErrorHandler, useValue: errors }] });
    const { fixture, root } = await render();
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    const button = find<HTMLButtonElement>(root, '#first button');
    button.click();
    await settle(fixture);
    animationAt(0).play.mockImplementation(() => {
      throw new Error('gone');
    });
    button.focus();
    button.click();
    await settle(fixture);
    expect(errors.handleError.mock.calls[0]?.[0].message).toContain('playback refused');
    expect(root.querySelector('[data-motion-control]')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('#first'));
  });

  it('lets a visitor resume who paused before these scenes were on the screen', async () => {
    const { fixture, root } = await render();
    TestBed.inject(MotionState).toggle();
    await settle(fixture);
    expect(root.querySelector('button')).toBeNull();
    FakeIntersectionObserver.created[0]?.report({ first: true, second: true });
    await settle(fixture);
    expect(animations).toHaveLength(0);
    const button = find<HTMLButtonElement>(root, '#first button');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    button.focus();
    button.click();
    await settle(fixture);
    expect(animations.map(animation => animation.playState)).toEqual(['running', 'running']);
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });

  it.each(['(prefers-reduced-motion: reduce)', '(forced-colors: active)'])(
    'gives the focus to the scene when %s takes a sign to resume before anything has played',
    async query => {
      const { fixture, root } = await render();
      TestBed.inject(MotionState).toggle();
      FakeIntersectionObserver.created[0]?.report({ first: true });
      await settle(fixture);
      const button = find<HTMLButtonElement>(root, '#first button');
      button.focus();
      FakeIntersectionObserver.created[0]?.report({ second: true });
      await settle(fixture);
      expect(document.activeElement).toBe(button);
      preference(query, true);
      await settle(fixture);
      expect(animations).toHaveLength(0);
      expect(root.querySelector('[data-motion-control]')).toBeNull();
      expect(document.activeElement).toBe(root.querySelector('#first'));
    },
  );

  it('gives the focus to a scene that was resumed with the keyboard while it was off the screen', async () => {
    const { fixture, root } = await render();
    TestBed.inject(MotionState).toggle();
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    const button = find<HTMLButtonElement>(root, '#first button');
    button.focus();
    FakeIntersectionObserver.created[0]?.report({ first: false });
    await settle(fixture);
    expect(document.activeElement).toBe(button);
    button.click();
    await settle(fixture);
    expect(root.querySelector('[data-motion-control]')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('#first'));
  });

  it.each(['server', 'browser'])(
    'logs nested parts safely on %s and retains their authored frame',
    async platform => {
      const errors = { handleError: jest.fn<void, [Error]>() };
      TestBed.configureTestingModule({
        providers: [
          { provide: PLATFORM_ID, useValue: platform },
          { provide: ErrorHandler, useValue: errors },
        ],
      });
      TestBed.overrideComponent(Example, {
        set: {
          template: `<bx-motion [score]="score" label="First"><div bxMotionPart="wheel">
        <span bxMotionPart="wheel">Inner content</span>
      </div></bx-motion>`,
        },
      });
      const { root } = await render();
      expect(errors.handleError.mock.calls[0]?.[0].message).toContain(
        'one moving entry per element branch',
      );
      expect(root.textContent).toContain('Inner content');
      expect(animations).toHaveLength(0);
      const host = find(root, 'bx-motion');
      expect(() =>
        motionParts(host, motionScore({ wheel: { kind: 'rotate', period: 36 } }), false),
      ).toThrow(/one moving entry per element branch/);
    },
  );

  it('applies step easing to each keyframe while leaving iteration timing linear', () => {
    const host = document.createElement('bx-motion');
    host.innerHTML = '<span bxMotionPart="blink">Blink</span>';
    const part = find(host, '[bxMotionPart]');
    const animate = jest.spyOn(part, 'animate');
    const playback = playMotion(
      host,
      [part],
      motionScore({
        blink: { kind: 'pulse', period: 4, peak: { opacity: 0 }, curve: 'step' },
      }),
    );
    playback.update(true, false);
    const frames = animationAt(0).effect.getKeyframes();
    expect(frames.map(frame => frame.easing)).toEqual(Array(frames.length).fill('steps(1, end)'));
    expect(frames.map(frame => frame['opacity'])).toEqual([1, 0, 1, 1]);
    expect(animate.mock.calls[0]?.[1]).not.toHaveProperty('easing');
    playback.destroy();
  });

  it.each([true, false])(
    'remeasures an SVG origin while preserving phase and moving=%s',
    moving => {
      const host = document.createElement('bx-motion');
      host.innerHTML = '<svg><g bxMotionPart="wheel" /></svg>';
      const part = find(host, 'g');
      part.setAttribute('bxMotionPart', 'wheel');
      const box = jest.fn(() => ({ x: 0, y: 0, width: 20, height: 20 }));
      Object.defineProperty(part, 'getBBox', { value: box });
      const playback = playMotion(
        host,
        [part],
        motionScore({ wheel: { kind: 'rotate', period: 36 } }),
      );
      playback.update(true, false);
      animationAt(0).currentTime = 1200;
      playback.update(moving, false);
      playback.resize(moving, false);
      expect(animations).toHaveLength(1);
      expect(animationAt(0).cancel).not.toHaveBeenCalled();
      box.mockReturnValue({ x: 10, y: 20, width: 40, height: 60 });
      playback.resize(moving, false);
      expect(animationAt(1).effect.getKeyframes()[0]?.['transform']).toContain(
        'translate(30px, 50px)',
      );
      expect(animationAt(1).currentTime).toBe(1200);
      expect(animationAt(1).playState).toBe(moving ? 'running' : 'paused');
      playback.resize(moving, false);
      expect(animations).toHaveLength(2);
      playback.destroy();
    },
  );

  it('remeasures a revealed part in a visible scene without resize or re-entry', async () => {
    const state = TestBed.inject(MotionState);
    const host = document.createElement('bx-motion');
    host.id = 'first';
    host.innerHTML = '<svg><g bxMotionPart="wheel" hidden /></svg>';
    document.body.append(host);
    const part = find(host, 'g');
    part.setAttribute('bxMotionPart', 'wheel');
    Object.defineProperty(part, 'getBBox', {
      value: () =>
        part.hasAttribute('hidden')
          ? { x: 0, y: 0, width: 0, height: 0 }
          : { x: 10, y: 20, width: 40, height: 60 },
    });
    jest
      .spyOn(part, 'getBoundingClientRect')
      .mockImplementation(
        () => ({ width: part.hasAttribute('hidden') ? 0 : 40, height: 60 }) as DOMRect,
      );
    let frame: FrameRequestCallback | undefined;
    const scheduled = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frame = callback;
      return 1;
    });
    const playback = playMotion(
      host,
      [part],
      motionScore({ wheel: { kind: 'rotate', period: 36 } }),
    );
    let moving = false;
    const release = state.register(
      host,
      1,
      (next, still) => {
        moving = next;
        playback.update(next, still);
      },
      () => playback.resize(moving, false),
    );
    FakeIntersectionObserver.created[0]?.report({ first: true });
    expect(animations).toHaveLength(0);
    part.removeAttribute('hidden');
    part.setAttribute('class', 'revealed');
    await Promise.resolve();
    expect(scheduled).toHaveBeenCalledTimes(1);
    frame?.(0);
    expect(animationAt(0).effect.getKeyframes()[0]?.['transform']).toContain(
      'translate(30px, 50px)',
    );
    expect(animationAt(0).currentTime).toBe(0);
    expect(animationAt(0).playState).toBe('running');
    release();
    playback.destroy();
    part.setAttribute('hidden', '');
    await Promise.resolve();
    expect(scheduled).toHaveBeenCalledTimes(1);
  });

  it('remeasures a scene when it becomes rendered again', () => {
    const state = TestBed.inject(MotionState);
    const host = document.createElement('bx-motion');
    host.id = 'first';
    const resize = jest.fn();
    const release = state.register(host, 1, jest.fn(), resize);
    const observer = FakeIntersectionObserver.created[0];
    observer?.report({ first: true });
    expect(resize).toHaveBeenCalledTimes(1);
    observer?.report({ first: true });
    expect(resize).toHaveBeenCalledTimes(1);
    observer?.report({ first: false });
    observer?.report({ first: true });
    expect(resize).toHaveBeenCalledTimes(2);
    release();
  });

  it('keeps the complete authored content and creates neither observer nor button on the server', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: PLATFORM_ID, useValue: 'server' }] });
    TestBed.overrideComponent(Example, {
      set: {
        template: `<bx-motion id="first" [score]="score" label="First"><span bxMotionPart="wheel">Complete content</span></bx-motion>
          <bx-motion id="second" [score]="score" label="Second" control="strip"><span bxMotionPart="wheel">Second content</span></bx-motion>`,
      },
    });
    const { root } = await render();
    expect(FakeIntersectionObserver.created).toHaveLength(0);
    expect(animations).toHaveLength(0);
    expect(root.querySelector('button')).toBeNull();
    expect(root.textContent).toContain('Complete content');
    // The strip is there from the first paint, before the browser takes over.
    expect([...root.querySelectorAll('.control-strip')].map(scene => scene.id)).toEqual(['second']);
  });
  it('retains the complete frame until visible, then pauses every scene in place from the one sign', async () => {
    const { fixture, root } = await render();
    expect(animations).toHaveLength(0);
    expect(root.querySelector('button')).toBeNull();
    expect(root.textContent).toContain('Complete content');
    // One for all scenes, one for all places of the sign.
    expect(FakeIntersectionObserver.created).toHaveLength(2);
    expect(root.querySelector('.control-strip, .controls')).toBeNull();
    FakeIntersectionObserver.created[0]?.report({ first: true, second: true });
    await settle(fixture);
    expect(animations.map(animation => animation.playState)).toEqual(['running', 'running']);
    expect(root.querySelector('.control-strip')).toBeNull();
    expect(root.querySelectorAll('button')).toHaveLength(1);
    const button = find<HTMLButtonElement>(root, '#first button');
    animationAt(0).currentTime = 1200;
    button.click();
    await settle(fixture);
    expect(animations.map(animation => animation.playState)).toEqual(['paused', 'paused']);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('#first [data-motion-control]')?.classList.contains('paused')).toBe(
      true,
    );
    expect(root.querySelector('#first')?.querySelectorAll('button')).toHaveLength(1);
    button.click();
    await settle(fixture);
    expect(animationAt(0).currentTime).toBe(1200);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    FakeIntersectionObserver.created[0]?.report({ first: false });
    expect(animationAt(0).playState).toBe('paused');
    expect(animationAt(0).cancel).not.toHaveBeenCalled();
    FakeIntersectionObserver.created[0]?.report({ first: true });
    expect(animations).toHaveLength(2);
    expect(animationAt(0).playState).toBe('running');
    expect(animationAt(0).currentTime).toBe(1200);
    expect(animationAt(0).cancel).not.toHaveBeenCalled();
    fixture.destroy();
    expect(animations.every(animation => animation.cancel.mock.calls.length === 1)).toBe(true);
    expect(FakeIntersectionObserver.created[0]?.disconnected).toBe(true);
  });

  it.each([
    { name: 'rotate', score: undefined },
    ...(['step', 'linear'] as const).map(curve => ({
      name: `keyframes with ${curve}`,
      score: motionScore({
        wheel: {
          kind: 'keyframes',
          period: 4,
          curve,
          frames: [{ at: 0 }, { at: 1, y: -12 }, { at: 4 }],
        },
      }),
    })),
  ])(
    '$name restores authored content for reduced motion, forced colours and print, and pauses a hidden tab',
    async ({ score }) => {
      const { fixture, root } = await render(score);
      FakeIntersectionObserver.created[0]?.report({ first: true });
      await settle(fixture);
      for (const query of [
        '(prefers-reduced-motion: reduce)',
        '(forced-colors: active)',
        'print',
      ]) {
        preference(query, true);
        await settle(fixture);
        expect(root.querySelector('button')).toBeNull();
        expect(root.querySelector('.controls')).toBeNull();
        expect(animations.at(-1)?.playState).toBe('idle');
        expect(root.textContent).toContain('Complete content');
        preference(query, false);
        await settle(fixture);
        expect(animations.at(-1)?.playState).toBe('running');
        expect(root.querySelectorAll('button')).toHaveLength(1);
      }
      jest.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(animations.at(-1)?.playState).toBe('paused');
      window.dispatchEvent(new Event('beforeprint'));
      expect(animations.at(-1)?.playState).toBe('idle');
    },
  );
  it('fills a wide ticker viewport and remeasures at the same paused time on resize', () => {
    const host = document.createElement('bx-motion');
    host.innerHTML = '<div bxMotionPart="row"><span>Text</span></div>';
    Object.defineProperty(host, 'clientWidth', { value: 600 });
    const part = find(host, '[bxMotionPart]');
    const bounds = jest
      .spyOn(part, 'getBoundingClientRect')
      .mockReturnValue({ width: 200, height: 40 } as DOMRect);
    const animate = jest.spyOn(part, 'animate');
    const playback = playMotion(host, [part], motionScore({ row: { kind: 'ticker', speed: 20 } }));
    playback.update(true, false);
    expect(part.children).toHaveLength(4);
    animationAt(0).currentTime = 1200;
    bounds.mockReturnValue({ width: 400, height: 40 } as DOMRect);
    playback.resize(false, false);
    expect(animate).toHaveBeenLastCalledWith(
      expect.any(Array),
      expect.objectContaining({ duration: 20_000 }),
    );
    expect(part.children).toHaveLength(3);
    expect(animationAt(1).currentTime).toBe(1200);
    expect(animationAt(1).playState).toBe('paused');
    expect(part.hasAttribute('style')).toBe(false);
    playback.destroy();
    expect(part.children).toHaveLength(1);
  });

  it.each([true, false])(
    'pauses an unmeasurable running ticker and resumes its phase with moving=%s on reveal',
    async moving => {
      const errors = { handleError: jest.fn<void, [Error]>() };
      TestBed.configureTestingModule({ providers: [{ provide: ErrorHandler, useValue: errors }] });
      TestBed.overrideComponent(Example, {
        set: {
          template: `<bx-motion id="first" [score]="score" label="Ticker">
            <div bxMotionPart="row"><span>Complete content</span></div>
          </bx-motion>`,
        },
      });
      const { fixture, root } = await render(motionScore({ row: { kind: 'ticker', speed: 20 } }));
      const part = find(root, '[bxMotionPart]');
      jest
        .spyOn(part, 'getBoundingClientRect')
        .mockImplementation(
          () => ({ width: part.hasAttribute('hidden') ? 0 : 200, height: 40 }) as DOMRect,
        );
      const frame = jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(42);
      FakeIntersectionObserver.created[0]?.report({ first: true });
      await settle(fixture);
      expect(animationAt(0).playState).toBe('running');
      animationAt(0).currentTime = 1200;
      part.setAttribute('hidden', '');
      await Promise.resolve();
      frame.mock.calls.at(-1)?.[0](0);
      expect(animationAt(0).playState).toBe('paused');
      expect(animationAt(0).currentTime).toBe(1200);
      expect(animationAt(0).cancel).not.toHaveBeenCalled();
      expect(animations).toHaveLength(1);
      if (!moving) TestBed.inject(MotionState).toggle();
      part.removeAttribute('hidden');
      await Promise.resolve();
      frame.mock.calls.at(-1)?.[0](0);
      expect(animations).toHaveLength(2);
      expect(animationAt(0).cancel).toHaveBeenCalledTimes(1);
      expect(animationAt(1).currentTime).toBe(1200);
      expect(animationAt(1).playState).toBe(moving ? 'running' : 'paused');
      expect(errors.handleError).not.toHaveBeenCalled();
      expect(find(root, 'bx-motion').getAttribute('data-motion-ready')).toBe('true');
    },
  );

  it('defers a zero-sized ticker at startup and retries when its box becomes measurable', () => {
    const host = document.createElement('bx-motion');
    host.innerHTML = '<div bxMotionPart="row"><span>Text</span></div>';
    const part = find(host, '[bxMotionPart]');
    const bounds = jest.spyOn(part, 'getBoundingClientRect').mockReturnValue({
      width: 0,
      height: 0,
    } as DOMRect);
    const playback = playMotion(host, [part], motionScore({ row: { kind: 'ticker', speed: 20 } }));
    playback.update(true, false);
    expect(animations).toHaveLength(0);
    expect(part.children).toHaveLength(1);
    bounds.mockReturnValue({ width: 200, height: 0 } as DOMRect);
    playback.resize(true, false);
    expect(animations).toHaveLength(0);
    bounds.mockReturnValue({ width: 200, height: 40 } as DOMRect);
    playback.resize(true, false);
    expect(animationAt(0).playState).toBe('running');
    playback.destroy();
  });

  it.each([true, false])(
    'rebuilds only the resized ticker, with a shared score entry: %s',
    shared => {
      const host = document.createElement('bx-motion');
      host.innerHTML = `<div><div bxMotionPart="first"><span>First</span></div></div>
      <div><div bxMotionPart="second"><span>Second</span></div></div>`;
      const first = find(host, '[bxMotionPart="first"]');
      const second = find(host, '[bxMotionPart="second"]');
      if (shared) second.setAttribute('bxMotionPart', 'first');
      const bounds = jest
        .spyOn(first, 'getBoundingClientRect')
        .mockReturnValue({ width: 200, height: 40 } as DOMRect);
      jest
        .spyOn(second, 'getBoundingClientRect')
        .mockReturnValue({ width: 200, height: 40 } as DOMRect);
      const playback = playMotion(
        host,
        [first, second],
        motionScore({
          first: { kind: 'ticker', speed: 20, stagger: 'even' },
          ...(shared ? {} : { second: { kind: 'ticker' as const, speed: 20 } }),
        }),
      );
      playback.update(true, false);
      animationAt(0).currentTime = 1200;
      animationAt(1).currentTime = 2400;
      playback.resize(false, false);
      expect(animations).toHaveLength(2);
      bounds.mockReturnValue({ width: 400, height: 40 } as DOMRect);
      playback.resize(false, false);
      expect(animations).toHaveLength(3);
      expect(animationAt(0).cancel).toHaveBeenCalledTimes(1);
      expect(animationAt(1).cancel).not.toHaveBeenCalled();
      expect(animationAt(1).currentTime).toBe(2400);
      expect(animationAt(2).currentTime).toBe(1200);
      expect(animationAt(2).playState).toBe('paused');
      playback.destroy();
    },
  );

  it('holds further scenes still at the shared visible-parts limit and admits them after a scene leaves', () => {
    const state = TestBed.inject(MotionState);
    const first = document.createElement('bx-motion');
    const second = document.createElement('bx-motion');
    first.id = 'first';
    second.id = 'second';
    const updateFirst = jest.fn();
    const updateSecond = jest.fn();
    const releaseFirst = state.register(first, 64, updateFirst);
    const releaseSecond = state.register(second, 64, updateSecond);
    FakeIntersectionObserver.created[0]?.report({ first: true, second: true });
    expect(updateFirst).toHaveBeenLastCalledWith(true, false);
    expect(updateSecond).toHaveBeenLastCalledWith(false, true);
    state.toggle();
    FakeIntersectionObserver.created[0]?.report({ first: false });
    expect(updateSecond).toHaveBeenLastCalledWith(false, true);
    expect(state.paused()).toBe(true);
    state.toggle();
    expect(updateSecond).toHaveBeenLastCalledWith(true, false);
    state.toggle();
    releaseFirst();
    releaseSecond();
    expect(state.paused()).toBe(true);
  });

  it('keeps a sequence entering after pause fully authored until the visitor resumes', async () => {
    const { fixture, root } = await render(
      motionScore({
        wheel: { kind: 'sequence', period: 10 },
      }),
    );
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    find<HTMLButtonElement>(root, '#first [data-motion-control] button').click();
    FakeIntersectionObserver.created[0]?.report({ second: true });
    await settle(fixture);
    expect(animations).toHaveLength(1);
    const second = find(root, '#second');
    expect(second.textContent).toContain('Second content');
    expect(second.querySelector('[data-motion-control]')).toBeNull();
    expect(getComputedStyle(find(second, '[bxMotionPart]')).opacity).not.toBe('0');
    find<HTMLButtonElement>(root, '#first [data-motion-control] button').click();
    await settle(fixture);
    expect(animations.map(animation => animation.playState)).toEqual(['running', 'running']);
  });

  it('moves focus to the labelled scene before reduced motion removes its focused control', async () => {
    const { fixture, root } = await render();
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    find<HTMLButtonElement>(root, '#first [data-motion-control] button').focus();
    preference('(prefers-reduced-motion: reduce)', true);
    await settle(fixture);
    expect(document.activeElement).toBe(root.querySelector('#first'));
    expect(root.querySelector('#first')?.getAttribute('tabindex')).toBe('-1');
    expect(root.querySelector('[data-motion-control]')).toBeNull();
    expect(animations.map(animation => animation.playState)).toEqual(['idle']);
  });

  it('keeps decorative scenes unfocusable and returns focus to the main content start', async () => {
    TestBed.overrideComponent(Example, {
      set: {
        template: `<main id="main" tabindex="-1">
          <bx-motion id="first" [score]="score" label="Drawing" decorative>
            <svg><g bxMotionPart="wheel" /></svg>
          </bx-motion>
        </main>`,
      },
    });
    const { fixture, root } = await render();
    const scene = find(root, '#first');
    expect(scene.getAttribute('role')).toBe('presentation');
    expect(scene.getAttribute('tabindex')).toBeNull();
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    find<HTMLButtonElement>(root, '#first [data-motion-control] button').focus();
    preference('(prefers-reduced-motion: reduce)', true);
    await settle(fixture);
    expect(document.activeElement).toBe(root.querySelector('#main'));
    expect(scene.getAttribute('tabindex')).toBeNull();
    expect(scene.querySelector('[data-motion-control]')).toBeNull();
  });

  it('keeps the complete sequence when reduced motion ends during a page pause', async () => {
    const { fixture, root } = await render(
      motionScore({ wheel: { kind: 'sequence', period: 10 } }),
    );
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    TestBed.inject(MotionState).toggle();
    preference('(prefers-reduced-motion: reduce)', true);
    preference('(prefers-reduced-motion: reduce)', false);
    await settle(fixture);
    expect(animations.map(animation => animation.playState)).toEqual(['idle']);
    expect(root.textContent).toContain('Complete content');
    find<HTMLButtonElement>(root, '#first [data-motion-control] button').click();
    await settle(fixture);
    expect(animations.map(animation => animation.playState)).toEqual(['idle', 'running']);
  });

  it.each([
    motionScore({ wheel: { kind: 'ticker', speed: 20 } }),
    motionScore({ wheel: { kind: 'travel', period: 10, along: 'missing' } }),
  ])('restores authored content after a measured ticker or travel refusal: %j', async score => {
    const errors = { handleError: jest.fn<void, [Error]>() };
    TestBed.configureTestingModule({ providers: [{ provide: ErrorHandler, useValue: errors }] });
    const { fixture, root } = await render(score);
    find(root, '#first [bxMotionPart]').innerHTML = '<span>Complete content</span>';
    // A measurable but too-short cycle is invalid; a hidden zero-width ticker is deferred.
    jest.spyOn(find(root, '#first [bxMotionPart]'), 'getBoundingClientRect').mockReturnValue({
      width: 1,
      height: 40,
    } as DOMRect);
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    expect(errors.handleError).toHaveBeenCalledTimes(1);
    expect(errors.handleError.mock.calls[0]?.[0].message).toContain('wheel');
    expect(String(errors.handleError.mock.calls[0]?.[0].cause)).toMatch(
      /wheel.*(?:period|along) limit/,
    );
    expect(animations).toHaveLength(0);
    expect(root.querySelector('#first')?.textContent?.trim()).toBe('Complete content');
    expect(root.querySelector('[data-motion-control]')).toBeNull();
  });

  it('handles rejected startup loading and resets pending so a later admission can retry', async () => {
    const errors = { handleError: jest.fn<void, [Error]>() };
    TestBed.configureTestingModule({ providers: [{ provide: ErrorHandler, useValue: errors }] });
    const { fixture, root } = await render();
    const fonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    try {
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: { ready: Promise.reject(new Error('Startup loading failed')) },
      });
      FakeIntersectionObserver.created[0]?.report({ first: true });
      await settle(fixture);
      expect(errors.handleError.mock.calls[0]?.[0].message).toContain('wheel');
      expect(root.querySelector('[data-motion-control]')).toBeNull();
      expect(animations).toHaveLength(0);
      Object.defineProperty(document, 'fonts', { configurable: true, value: undefined });
      TestBed.inject(MotionState).toggle();
      TestBed.inject(MotionState).toggle();
      await settle(fixture);
      expect(animations.map(animation => animation.playState)).toEqual(['running']);
    } finally {
      if (fonts) Object.defineProperty(document, 'fonts', fonts);
      else Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('reports a refused runtime by entry, restores the still frame and can retry', async () => {
    const errors = { handleError: jest.fn() };
    TestBed.configureTestingModule({ providers: [{ provide: ErrorHandler, useValue: errors }] });
    const { fixture, root } = await render();
    const animate = jest.spyOn(Element.prototype, 'animate');
    animate.mockImplementationOnce(() => {
      throw new Error('Invalid geometry');
    });
    FakeIntersectionObserver.created[0]?.report({ first: true });
    await settle(fixture);
    expect(errors.handleError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Motion "wheel": playback refused',
        cause: expect.objectContaining({ message: 'Invalid geometry' }) as unknown,
      }),
    );
    expect(root.querySelector('[data-motion-control]')).toBeNull();
    expect(root.textContent).toContain('Complete content');
    const state = TestBed.inject(MotionState);
    state.toggle();
    state.toggle();
    await settle(fixture);
    expect(animations.map(animation => animation.playState)).toEqual(['running']);
    expect(root.querySelector('[data-motion-control]')).not.toBeNull();
  });

  it('observes part sizes, batches geometry notifications and cancels work on release', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'ResizeObserver');
    let notify = (): void => undefined;
    const observe = jest.fn<void, [Element]>();
    const disconnect = jest.fn<void, []>();
    class FakeResizeObserver {
      public readonly observe = observe;
      public readonly disconnect = disconnect;

      constructor(callback: () => void) {
        notify = callback;
      }
    }
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      value: FakeResizeObserver,
    });
    const frame = jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(42);
    const cancel = jest.spyOn(window, 'cancelAnimationFrame').mockReturnValue(undefined);
    const state = TestBed.inject(MotionState);
    const resize = jest.fn();
    const host = document.createElement('bx-motion');
    host.innerHTML = '<span bxMotionPart="wheel"></span>';
    const release = state.register(host, 1, jest.fn(), resize);
    try {
      expect(observe.mock.calls.map(([element]) => element)).toEqual([
        host,
        host.firstElementChild,
      ]);
      notify();
      notify();
      window.dispatchEvent(new Event('resize'));
      window.dispatchEvent(new Event('resize'));
      expect(frame).toHaveBeenCalledTimes(1);
      expect(resize).not.toHaveBeenCalled();
      frame.mock.calls[0]?.[0](0);
      expect(resize).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('resize'));
    } finally {
      release();
      if (original) Object.defineProperty(window, 'ResizeObserver', original);
      else Reflect.deleteProperty(window, 'ResizeObserver');
    }
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith(42);
  });

  it('creates no animation or control under reduced motion, or when WAAPI is unavailable', async () => {
    const { fixture, root } = await render();
    preference('(prefers-reduced-motion: reduce)', true);
    FakeIntersectionObserver.created[0]?.report({ first: true, second: true });
    await settle(fixture);
    expect(animations).toHaveLength(0);
    expect(root.querySelector('button')).toBeNull();
    fixture.destroy();
    Reflect.deleteProperty(Element.prototype, 'animate');
    const next = TestBed.createComponent(Example);
    await settle(next);
    expect((next.nativeElement as HTMLElement).querySelector('button')).toBeNull();
    expect(animations).toHaveLength(0);
  });

  it('remembers the pause for the whole visit, through a fragment and on the next page', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([
          { path: 'first', component: Example },
          { path: 'second', component: Example },
        ]),
      ],
    });
    await useLanguage();
    const { fixture } = await RouterTestingHarness.create('/first');
    const root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    const state = TestBed.inject(MotionState);
    const router = TestBed.inject(Router);
    const enter = async (url: string): Promise<HTMLButtonElement> => {
      await router.navigateByUrl(url);
      await settle(fixture);
      expect(router.url).toBe(url);
      // Each page has two observers, for its scenes and for the places of the sign.
      FakeIntersectionObserver.created.at(-2)?.report({ first: true });
      await settle(fixture);
      return find<HTMLButtonElement>(root, '#first button');
    };
    const sign = await enter('/first');
    expect(animations.map(animation => animation.playState)).toEqual(['running']);
    sign.click();
    expect(await enter('/first#next')).toBe(sign);
    expect(state.paused()).toBe(true);
    expect(animations.map(animation => animation.playState)).toEqual(['paused']);

    const next = await enter('/second');
    expect(next).not.toBe(sign);
    expect(state.paused()).toBe(true);
    expect(state.available()).toBe(true);
    expect(next.getAttribute('aria-pressed')).toBe('true');
    // The scene of the first page is gone, and the one of the second has not started.
    expect(animations.map(animation => animation.playState)).toEqual(['idle']);
  });

  it('refuses text in decorative scenes, unknown parts and excessive DOM before animation', () => {
    const host = document.createElement('bx-motion');
    host.innerHTML = '<div data-motion-content><span bxMotionPart="wheel">Text</span></div>';
    const score = motionScore({ wheel: { kind: 'rotate', period: 36 } });
    expect(() => motionParts(host, score, true)).toThrow(/decorative text limit/);
    expect(() => motionParts(host, {}, false)).toThrow(/wheel.*limit/);
    host.replaceChildren(...Array.from({ length: 401 }, () => document.createElement('span')));
    expect(() => motionParts(host, score, false)).toThrow(/nodes.*400/);
  });

  it.each([
    ['plays', 0],
    ['refuses', 1],
  ])(
    '%s a scene with a framed control and %i nodes more than there is room for',
    async (_, more) => {
      const errors = { handleError: jest.fn<void, [Error]>() };
      TestBed.configureTestingModule({ providers: [{ provide: ErrorHandler, useValue: errors }] });
      // Of the 400 nodes 11 are the control, one is the wrapper of the content and one the moving part.
      TestBed.overrideComponent(Example, {
        set: {
          template: `<bx-motion id="first" [score]="score" label="First" control="strip" look="boxed">
          <span bxMotionPart="wheel">Complete content</span>${'<i></i>'.repeat(387 + more)}
        </bx-motion>`,
        },
      });
      const { fixture, root } = await render();
      FakeIntersectionObserver.created[0]?.report({ first: true });
      await settle(fixture);
      if (more) {
        expect(errors.handleError.mock.calls[0]?.[0].message).toContain('nodes limit');
        expect(root.querySelector('button')).toBeNull();
      } else {
        expect(errors.handleError).not.toHaveBeenCalled();
        expect(root.querySelector('bx-icon-button button')).not.toBeNull();
        expect(root.querySelectorAll('#first *')).toHaveLength(MOTION_LIMITS.nodes);
      }
      expect(animations).toHaveLength(1 - more);
    },
  );

  it('allows article headers but refuses page header landmarks and every real form', () => {
    const container = document.createElement('div');
    const score = motionScore({ wheel: { kind: 'rotate', period: 36 } });
    for (const markup of [
      '<article><header><bx-motion /></header></article>',
      '<main><header><bx-motion /></header></main>',
    ]) {
      container.innerHTML = markup;
      expect(motionParts(find(container, 'bx-motion'), score, false)).toEqual([]);
    }
    for (const markup of [
      '<header><bx-motion /></header>',
      '<main><div role="banner"><bx-motion /></div></main>',
      '<article><form><bx-motion /></form></article>',
    ]) {
      container.innerHTML = markup;
      expect(() => motionParts(find(container, 'bx-motion'), score, false)).toThrow(/location/);
    }
  });

  it('makes ticker copies inert and hidden, and removes them in every still state', () => {
    const host = document.createElement('bx-motion');
    host.innerHTML = '<div bxMotionPart="row"><span id="original">Complete text</span></div>';
    const part = find(host, '[bxMotionPart]');
    jest
      .spyOn(part, 'getBoundingClientRect')
      .mockImplementation(
        () =>
          ({ width: 200, height: part.hasAttribute('data-motion-ticker') ? 24 : 48 }) as DOMRect,
      );
    const playback = playMotion(host, [part], motionScore({ row: { kind: 'ticker', speed: 20 } }));
    expect(part.hasAttribute('data-motion-ticker')).toBe(false);
    playback.update(true, false);
    expect(part.hasAttribute('data-motion-ticker')).toBe(true);
    expect(part.style.minHeight).toBe('3rem');
    expect(part.children).toHaveLength(2);
    expect(part.lastElementChild?.getAttribute('aria-hidden')).toBe('true');
    expect(part.lastElementChild?.hasAttribute('inert')).toBe(true);
    expect(part.lastElementChild?.hasAttribute('id')).toBe(false);
    playback.update(false, true);
    expect(part.hasAttribute('data-motion-ticker')).toBe(false);
    expect(part.style.minHeight).toBe('');
    expect(part.children).toHaveLength(1);
    playback.update(true, false);
    expect(part.hasAttribute('data-motion-ticker')).toBe(true);
    playback.destroy();
    expect(part.hasAttribute('data-motion-ticker')).toBe(false);
    expect(part.style.minHeight).toBe('');
    expect(part.hasAttribute('style')).toBe(false);
    expect(part.textContent).toBe('Complete text');
  });

  it('rolls back ticker copies when the measured cycle or duplicated DOM exceeds its limit', () => {
    const host = document.createElement('bx-motion');
    host.innerHTML = '<div bxMotionPart="row"><span>Text</span></div>';
    const part = find(host, '[bxMotionPart]');
    const score = motionScore({ row: { kind: 'ticker', speed: 20 } });
    const playback = playMotion(host, [part], score);
    const bounds = jest.spyOn(part, 'getBoundingClientRect').mockReturnValue({
      width: 1,
      height: 40,
    } as DOMRect);
    expect(() => playback.update(true, false)).toThrow(/row.*period limit/);
    expect(part.hasAttribute('data-motion-ticker')).toBe(false);
    expect(part.children).toHaveLength(1);
    bounds.mockReturnValue({ width: 200, height: 40 } as DOMRect);
    part.replaceChildren(...Array.from({ length: 201 }, () => document.createElement('span')));
    expect(() => playback.update(true, false)).toThrow(/nodes.*400/);
    expect(part.children).toHaveLength(201);
    expect(animations).toHaveLength(0);
  });
});

describe('project motion', () => {
  it('shares the pause sign, visibility and budget and releases its place', () => {
    const state = TestBed.inject(MotionState);
    const first = document.createElement('section');
    first.id = 'terminal';
    const second = document.createElement('section');
    second.id = 'ball';
    const update = jest.fn();
    const register = (count: number): (() => void) =>
      TestBed.runInInjectionContext(() => registerMotionScene(first, count, jest.fn()));
    for (const count of [0, 0.5, 65]) expect(() => register(count)).toThrow();
    const stop = register(64);
    const release = TestBed.runInInjectionContext(() => registerMotionScene(second, 33, update));
    TestBed.tick();
    expect(update).toHaveBeenLastCalledWith(false, true);
    expect(FakeIntersectionObserver.created).toHaveLength(0);
    const removeSign = state.registerPageControl();
    TestBed.tick();
    const observer = FakeIntersectionObserver.created[0];
    observer?.report({ terminal: true, ball: true });
    expect(update).toHaveBeenLastCalledWith(false, true);
    stop();
    expect(update).toHaveBeenLastCalledWith(true, false);
    state.toggle();
    expect(update).toHaveBeenLastCalledWith(false, false);
    state.toggle();
    observer?.report({ ball: false });
    expect(update).toHaveBeenLastCalledWith(false, false);
    observer?.report({ ball: true });
    preference('print', true);
    expect(update).toHaveBeenLastCalledWith(false, true);
    preference('print', false);
    expect(update).toHaveBeenLastCalledWith(true, false);
    removeSign();
    TestBed.tick();
    expect(update).toHaveBeenLastCalledWith(false, true);
    expect(observer?.disconnected).toBe(true);
    release();
  });

  it('keeps other scenes responsive when a project callback fails', () => {
    const errors = { handleError: jest.fn() };
    TestBed.configureTestingModule({ providers: [{ provide: ErrorHandler, useValue: errors }] });
    const state = TestBed.inject(MotionState);
    const removeSign = state.registerPageControl();
    const problem = new Error('project playback failed');
    const stop = TestBed.runInInjectionContext(() =>
      registerMotionScene(document.createElement('section'), 1, moving => {
        if (moving) throw problem;
      }),
    );
    const ball = document.createElement('section');
    ball.id = 'ball';
    const update = jest.fn();
    const release = TestBed.runInInjectionContext(() => registerMotionScene(ball, 1, update));
    TestBed.tick();
    FakeIntersectionObserver.created[0]?.report({ '': true, ball: true });
    expect(errors.handleError).toHaveBeenCalledWith(problem);
    expect(update).toHaveBeenLastCalledWith(true, false);
    stop();
    release();
    removeSign();
  });

  it('holds terminal steps and rebuilds around a resized drawing at the paused time', () => {
    const host = document.createElement('div');
    const part = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    host.append(part);
    part.setAttribute('bxMotionPart', 'cursor');
    let width = 20;
    Object.assign(part, { getBBox: () => ({ x: 0, y: 0, width, height: 8 }) });
    const playback = playMotion(
      host,
      [part],
      motionScore({
        cursor: {
          kind: 'keyframes',
          period: 4,
          curve: 'step',
          frames: [
            { at: 0 },
            { at: 1, x: 10, y: 8, scaleX: 0.5, scaleY: 1.25 },
            { at: 3, opacity: 0 },
            { at: 4 },
          ],
        },
      }),
    );
    playback.update(true, false);
    const first = animationAt(0);
    expect(first.effect.getKeyframes()[1]).toEqual({
      offset: 0.25,
      easing: 'steps(1, end)',
      opacity: 1,
      transform:
        'translate(10px, 4px) translate(10px, 8px) scale(0.5, 1.25) translate(-10px, -4px)',
    });
    first.currentTime = 1800;
    playback.update(false, false);
    width = 40;
    playback.resize(false, false);
    expect(first.cancel).toHaveBeenCalled();
    const resized = animationAt(1);
    expect(resized.effect.getKeyframes()[1]?.['transform']).toContain('translate(20px, 4px)');
    expect(resized.currentTime).toBe(1800);
    expect(resized.playState).toBe('paused');
    playback.update(false, true);
    expect(resized.cancel).toHaveBeenCalled();
  });
});

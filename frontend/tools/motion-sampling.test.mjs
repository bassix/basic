import assert from 'node:assert/strict';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';

import { hasChangingMotion } from '../e2e/helpers/motion-sampling.ts';

// Model WAAPI's timing and linear interpolation; no browser or server is needed.
function fixture(plan, styleAt) {
  class Element {}
  const target = new Element();
  const sampled = [];
  let time = 2345;
  const animation = {
    effect: {
      target,
      getTiming: () => ({ duration: plan.duration, delay: plan.delay, iterations: Infinity }),
      getKeyframes: () =>
        plan.frames.map((frame, index) => ({
          ...frame,
          computedOffset: frame.offset ?? index / (plan.frames.length - 1),
        })),
      getComputedTiming: () => ({
        // An infinite effect is before-active until max(delay, 0), even for a negative delay.
        progress:
          time < Math.max(plan.delay ?? 0, 0)
            ? null
            : ((time - (plan.delay ?? 0)) / plan.duration) % 1,
      }),
    },
    get currentTime() {
      return time;
    },
    set currentTime(value) {
      time = value;
    },
    playState: 'running',
    pause() {
      this.playState = 'paused';
    },
    play() {
      this.playState = 'running';
    },
  };
  const check = runInNewContext(`(${hasChangingMotion.toString()})`, {
    Element,
    getComputedStyle: () => {
      const { progress } = animation.effect.getComputedTiming();
      sampled.push({ time, progress });
      return progress === null ? { transform: 'none', opacity: '1' } : styleAt(progress);
    },
  });
  return { animation, sampled, check: () => check({ getAnimations: () => [animation] }) };
}

function opacityAt(frames, phase) {
  for (let index = 1; index < frames.length; index++) {
    const previous = frames[index - 1];
    const next = frames[index];
    if (phase <= next.offset) {
      const progress = (phase - previous.offset) / (next.offset - previous.offset);
      return previous.opacity + (next.opacity - previous.opacity) * progress;
    }
  }
  return frames.at(-1).opacity;
}

for (const shape of ['wave', 'ramp']) {
  it(`detects short ${shape} pulses with advanced offsets and restores playback`, () => {
    for (const share of [0.01, 0.1, 0.17]) {
      for (const offset of [0, 1.5, 7.5]) {
        const plan = {
          duration: 9000,
          delay: -offset * 1000,
          frames:
            shape === 'ramp'
              ? [
                  { opacity: 1, offset: 0 },
                  { opacity: 0.5, offset: share },
                  { opacity: 0.5, offset: 1 },
                ]
              : [
                  { opacity: 1, offset: 0 },
                  { opacity: 0.5, offset: share / 2 },
                  { opacity: 1, offset: share },
                  { opacity: 1, offset: 1 },
                ],
        };
        const styleAt = phase => ({
          transform: 'none',
          opacity: String(opacityAt(plan.frames, phase)),
        });
        if (share === 0.1) {
          // Both pulse shapes are constant at all four old probes, regardless of delay.
          assert.equal(
            new Set([0.1, 0.35, 0.65, 0.9].map(phase => styleAt(phase).opacity)).size,
            1,
          );
        }
        const scene = fixture(plan, styleAt);
        assert.equal(scene.check(), true, `${shape}, share ${share}, offset ${offset}`);
        assert.ok(scene.sampled.every(({ time }) => time >= Math.max(plan.delay, 0)));
        assert.equal(scene.animation.currentTime, 2345);
        assert.equal(scene.animation.playState, 'running');
      }
    }
  });
}

for (const delay of [-6000, 9000]) {
  it(`samples every keyframe and midpoint at its intended active phase with delay ${delay} ms`, () => {
    const plan = {
      duration: 9000,
      delay,
      frames: [
        { opacity: 1, offset: 0 },
        { opacity: 0.5, offset: 0.05 },
        { opacity: 1, offset: 0.1 },
        { opacity: 1, offset: 1 },
      ],
    };
    const scene = fixture(plan, phase => ({
      transform: 'none',
      opacity: String(opacityAt(plan.frames, phase)),
    }));
    assert.equal(scene.check(), true);
    const intended = [0, 0.05, 0.1, 0, 0.025, 0.075, 0.55];
    assert.equal(scene.sampled.length, intended.length);
    for (const [index, { time, progress }] of scene.sampled.entries()) {
      assert.ok(time >= Math.max(delay, 0), `sample ${index}: ${time} ms`);
      assert.notEqual(progress, null, `sample ${index} must be active`);
      assert.ok(Math.abs(progress - intended[index]) < 1e-12, `sample ${index}: phase ${progress}`);
    }
  });
}

it('samples between keyframes whose rendered endpoint transforms coincide', () => {
  const scene = fixture({ duration: 9000, delay: -7500, frames: [{}, {}] }, phase => ({
    transform: phase > 0 && phase < 1 ? 'matrix(-1, 0, 0, -1, 0, 0)' : 'matrix(1, 0, 0, 1, 0, 0)',
    opacity: '1',
  }));
  assert.equal(scene.check(), true);
});

it('still rejects an animation with no rendered change', () => {
  const scene = fixture({ duration: 9000, delay: 6000, frames: [{}, {}] }, () => ({
    transform: 'none',
    opacity: '0.5',
  }));
  assert.equal(scene.check(), false);
  assert.equal(scene.animation.currentTime, 2345);
  assert.equal(scene.animation.playState, 'running');
});

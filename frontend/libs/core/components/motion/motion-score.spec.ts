import { MOTION_LIMITS, type MotionEntry, motionSceneLimit, motionScore } from './motion-score';

describe('motionScore', () => {
  it('accepts boundary values and freezes artwork without freezing the caller’s objects', () => {
    const peak = { scale: 1.25, opacity: 0, x: -400, y: 400 };
    const score = motionScore({ highlight: { kind: 'pulse', period: 240, peak } });
    peak.scale = 1;
    expect(score.highlight.peak.scale).toBe(1.25);
    expect(Object.isFrozen(score.highlight.peak)).toBe(true);
    expect(Object.isFrozen(score)).toBe(true);
    expect(motionScore({ wheel: { kind: 'rotate', period: 1 } }).wheel.period).toBe(1);
  });

  it.each([
    { kind: 'rotate', period: 0.99 },
    { kind: 'rotate', period: 241 },
    { kind: 'rotate', period: Number.NaN },
    { kind: 'rotate', period: 10, origin: [401, 0] },
    { kind: 'rotate', period: 10, offset: -1 },
    { kind: 'rotate', period: 10, stagger: 11 },
    { kind: 'pulse', period: 2, peak: { scale: 1.26 } },
    { kind: 'pulse', period: 2, peak: { scale: 0.49 } },
    { kind: 'pulse', period: 2, peak: { opacity: 1.1 } },
    { kind: 'pulse', period: 2, peak: { x: 401 } },
    { kind: 'pulse', period: 2, peak: { y: -401 } },
    { kind: 'pulse', period: 2, peak: {}, share: 0 },
    { kind: 'pulse', period: 2, peak: {}, attack: 1 },
    { kind: 'pulse', period: 2, peak: { scale: 1.1 }, curve: 'step' },
    { kind: 'ticker', speed: 0 },
    { kind: 'ticker', speed: 401 },
    { kind: 'sequence', period: 12, rise: -1 },
    { kind: 'hop', period: 12, height: 20, stops: 1 },
    { kind: 'hop', period: 12, height: 20, stops: 2.5 },
    { kind: 'hop', period: 12, height: 20, stops: 25 },
    { kind: 'hop', period: 12, height: 401, stops: 4 },
    { kind: 'hop', period: 12, height: 20, stops: 4, squash: 0.4 },
    { kind: 'travel', period: 12, along: '' },
    { kind: 'travel', period: 12, along: 'route', fade: 0.6 },
  ] as MotionEntry[])('names the entry and limit when refusing %j', entry => {
    expect(() => motionScore({ artwork: entry })).toThrow(/artwork.*limit/);
  });

  const crest = { name: 'crest', at: 0.5, share: 0.25 };
  it('copies and freezes named dwell points', () => {
    const dwell = [{ ...crest }];
    const score = motionScore({ dot: { kind: 'travel', period: 8, along: 'route', dwell } });
    dwell.splice(0);
    expect(score.dot.dwell).toEqual([crest]);
    expect(Object.isFrozen(score.dot.dwell)).toBe(true);
    expect(Object.isFrozen(score.dot.dwell[0])).toBe(true);
  });

  it.each(
    [
      [{ ...crest, name: ' ' }],
      [{ ...crest, at: -0.1 }],
      [{ ...crest, at: 1.1 }],
      [{ ...crest, share: Number.NaN }],
      [{ ...crest, share: 0 }],
      [{ ...crest, extra: true }],
      [crest, { ...crest, at: 0.75 }],
      [crest, { ...crest, name: 'again' }],
      [crest, { name: 'end', at: 1, share: 0.75 }],
      Array.from({ length: 10 }, (_, i) => ({ name: String(i), at: i / 10, share: 0.1 })),
      Array.from({ length: 25 }, (_, i) => ({ name: String(i), at: i / 25, share: 0.01 })),
    ].map(dwell => ({ dwell })),
  )('refuses invalid rests %j', ({ dwell }) => {
    expect(() =>
      motionScore({ dot: { kind: 'travel', period: 8, along: 'route', dwell } }),
    ).toThrow(/dot.*dwell.*limit/);
  });

  it('checks structural scene limits at the DOM boundary', () => {
    expect(() => motionSceneLimit('wheel', 'parts', MOTION_LIMITS.parts)).not.toThrow();
    expect(() => motionSceneLimit('wheel', 'parts', MOTION_LIMITS.parts + 1)).toThrow(/wheel.*64/);
    expect(() => motionSceneLimit('wheel', 'nodes', MOTION_LIMITS.nodes + 1)).toThrow(/wheel.*400/);
  });
  it('refuses free-form fields instead of silently ignoring artwork mistakes', () => {
    const invalid = { kind: 'pulse', period: 9, peak: { opacity: 0.5, shadow: 10 } } as MotionEntry;
    expect(() => motionScore({ highlight: invalid })).toThrow(/highlight.*limit/);
    expect(() => motionScore({ wheel: { kind: 'rotate', period: 9, css: 'color' } })).toThrow(
      /wheel.*limit/,
    );
    expect(() => motionScore({ row: { kind: 'ticker', speed: 20, period: 9 } })).toThrow(
      /row.*limit/,
    );
  });
});

describe('keyframe admission', () => {
  it('copies and freezes the list and each timed value', () => {
    const end = { at: 2, x: 400 };
    const frames = [{ at: 0 }, end];
    const { ball } = motionScore({ ball: { kind: 'keyframes', period: 2, frames } });
    end.x = 401;
    frames.pop();
    expect(ball.frames[1]).toEqual({ at: 2, x: 400 });
    expect(Object.isFrozen(ball.frames[1])).toBe(true);
    expect(Object.isFrozen(ball.frames)).toBe(true);
  });

  it.each([
    { frames: [] },
    { frames: [{ at: 1 }, { at: 2 }] },
    { frames: [{ at: 0 }, { at: 1 }] },
    { frames: [{ at: 0 }, { at: 0 }, { at: 2 }] },
    { frames: [{ at: 0 }, { at: 1 }, { at: 0.5 }, { at: 2 }] },
    {
      frames: Array.from({ length: MOTION_LIMITS.frames + 1 }, (_, i) => ({
        at: (2 * i) / MOTION_LIMITS.frames,
      })),
    },
    ...[
      { opacity: 1.1 },
      { scaleX: 0.49 },
      { scaleY: 1.26 },
      { x: Infinity },
      { y: -401 },
      { color: 'red' },
    ].map(value => ({ frames: [{ at: 0, ...value }, { at: 2 }] })),
  ])('refuses invalid timing or properties in case $#', ({ frames }) => {
    expect(() => motionScore({ ball: { kind: 'keyframes', period: 2, frames } })).toThrow(
      /ball.*limit/,
    );
  });
});

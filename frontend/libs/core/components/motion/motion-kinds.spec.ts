import { type MotionGeometry, motionPlan } from './motion-kinds';
import { motionScore } from './motion-score';

const score = motionScore({
  wheel: { kind: 'rotate', period: 36, origin: [10, 20] },
  highlight: { kind: 'pulse', period: 9, peak: { scale: 1.05, opacity: 0.5 }, stagger: 'scatter' },
  row: { kind: 'ticker', speed: 20 },
  lines: { kind: 'sequence', period: 12 },
  dot: { kind: 'hop', period: 10, stops: 4, height: 20 },
  packet: { kind: 'travel', period: 8, along: 'route' },
});
const geometry: MotionGeometry = {
  index: 0,
  count: 3,
  width: 200,
  base: 'translateX(5px)',
  path: {
    getTotalLength: () => 100,
    getPointAtLength: length => ({ x: length, y: length / 2 }) as DOMPoint,
  },
};

describe('motion kinds', () => {
  it.each(Object.entries(score))(
    '%s emits only transform and opacity in monotonic keyframes',
    (_name, entry) => {
      const plan = motionPlan(entry, geometry);
      expect(plan.duration).toBeGreaterThanOrEqual(1000);
      const offsets = plan.frames.flatMap(frame =>
        frame.offset === undefined ? [] : [frame.offset],
      );
      expect(offsets).toEqual([...offsets].sort((a, b) => Number(a) - Number(b)));
      for (const frame of plan.frames) {
        expect(
          Object.keys(frame).every(key => ['transform', 'opacity', 'offset'].includes(key)),
        ).toBe(true);
        if (frame.transform) expect(frame.transform).toMatch(/^translateX\(5px\)/);
      }
    },
  );
  it('turns around the authored SVG origin and returns a pulse to its authored frame', () => {
    const rotation = motionPlan(score.wheel, geometry).frames;
    expect(rotation.at(-1)?.transform).toContain(
      'translate(10px, 20px) rotate(360deg) translate(-10px, -20px)',
    );
    const pulse = motionPlan(score.highlight, geometry).frames;
    expect(pulse.at(-1)?.transform).toBe(pulse[0]?.transform);
    expect(pulse[1]?.opacity).toBe(0.5);
    const ramp = motionPlan({ ...score.highlight, shape: 'ramp' }, geometry).frames;
    expect(ramp.at(-1)?.transform).toBe(ramp[1]?.transform);
  });
  it('sets the ticker pace from distance and keeps scatter deterministic', () => {
    expect(motionPlan(score.row, geometry).duration).toBe(10_000);
    expect(motionPlan(score.row, { ...geometry, width: -200 }).duration).toBe(10_000);
    const first = motionPlan(score.highlight, { ...geometry, index: 2 });
    expect(first).toEqual(motionPlan(score.highlight, { ...geometry, index: 2 }));
    expect(first.delay).toBeGreaterThan(0);
    expect(
      motionPlan({ ...score.wheel, stagger: 'even', offset: 1 }, { ...geometry, index: 1 }).delay,
    ).toBe(11_000);
  });
  it('starts later document parts later for numeric and even stagger', () => {
    for (const stagger of [0.2, 'even'] as const) {
      const delays = [0, 1, 2].map(
        index => motionPlan({ ...score.wheel, stagger }, { ...geometry, index }).delay,
      );
      expect(delays[0]).toBe(0);
      expect(delays[1]).toBeGreaterThan(delays[0] ?? 0);
      expect(delays[2]).toBeGreaterThan(delays[1] ?? 0);
    }
  });
  it('keeps an explicit offset ahead in the cycle while stagger delays later parts', () => {
    expect(motionPlan({ ...score.wheel, offset: 2 }, geometry).delay).toBe(-2000);
    for (const stagger of [0.2, 'even', 'scatter'] as const) {
      for (const index of [0, 1, 2]) {
        const part = { ...geometry, index };
        const baseline = motionPlan({ ...score.wheel, stagger }, part);
        expect(motionPlan({ ...score.wheel, stagger, offset: 2 }, part).delay).toBeCloseTo(
          baseline.delay - 2000,
          8,
        );
      }
    }
  });
  it('reveals each sequence group in its own phase and holds its lines together', () => {
    const first = motionPlan(score.lines, { ...geometry, groups: [1, 2], step: 1 });
    const second = motionPlan(score.lines, { ...geometry, groups: [1, 2], step: 2 });
    expect(first.frames[1]?.offset).toBe(0);
    expect(first.frames[4]?.offset).toBe(0.5);
    expect(second.frames[1]?.offset).toBe(0.5);
    expect(second.frames[4]?.offset).toBe(1);
  });
  it('samples a path from the authored start, fading both ends without offset-path', () => {
    const frames = motionPlan(score.packet, geometry).frames;
    expect(frames[0]?.opacity).toBe(0);
    expect(frames.at(-1)?.opacity).toBe(0);
    expect(frames[30]?.opacity).toBe(1);
    expect(frames.at(-1)?.transform).toBe('translateX(5px) translate(100px, 50px)');
  });
  it('starts and ends a hopping dot at its authored first stop', () => {
    const frames = motionPlan(score.dot, geometry).frames;
    expect(frames[0]?.transform).toContain('translate(0px, 0px)');
    expect(frames.at(-1)?.transform).toBe(frames[0]?.transform);
    expect(frames.find(frame => frame.offset === 0.25)?.transform).toContain('translate(20px,');
  });

  it('samples each flight around the centre with a parabolic lift and the original landing', () => {
    const frames = motionPlan({ ...score.dot, share: 0.5, squash: 0.6 }, geometry).frames;
    for (let stop = 0; stop < 4; stop++) {
      const start = (stop + 0.5) / 4;
      const end = (stop + 1) / 4;
      const flight = frames.filter(
        ({ offset }) => Number(offset) >= start && Number(offset) <= end,
      );
      expect(flight.length).toBeGreaterThan(3);
      expect(flight[0]?.offset).toBe(start);
      expect(flight.find(frame => frame.offset === start + 0.0625)?.transform).toContain(
        'scaleY(1)',
      );
      expect(flight.at(-1)?.offset).toBe(end);
      expect(flight.at(-1)?.transform).toContain('scaleY(0.6)');
      for (const frame of flight) {
        const t = (Number(frame.offset) - start) / (end - start);
        const angle = ((stop + t) * Math.PI) / 2;
        const radius = 25 - 20 * (t - 0.5) ** 2;
        const match = frame.transform?.match(/translate\(([^,]+)px, ([^)]+)px\) scaleY/);
        expect(Number(match?.[1])).toBeCloseTo(radius * Math.sin(angle), 8);
        expect(Number(match?.[2])).toBeCloseTo(20 - radius * Math.cos(angle), 8);
      }
    }
  });

  it('rests on and between samples for exact cycle shares with position and fade held', () => {
    const dwell = [
      { name: 'early', at: 0.125, share: 0.25 },
      { name: 'middle', at: 0.5, share: 0.125 },
    ];
    const plan = motionPlan({ ...score.packet, fade: 0.25, dwell }, geometry);
    expect(plan.duration).toBe(8000);
    expect(plan.frames).toHaveLength(64);
    for (const [x, arrival, share, opacity] of [
      [12.5, 0.078125, 0.25, 0.5],
      [50, 0.5625, 0.125, 1],
    ] as const) {
      const held = plan.frames.filter(frame => frame.transform?.includes(`translate(${x}px,`));
      expect(held.map(frame => frame.offset)).toEqual([arrival, arrival + share]);
      expect(held.map(frame => frame.opacity)).toEqual([opacity, opacity]);
    }
    expect(plan.frames.at(-1)?.offset).toBe(1);
    expect(motionPlan({ ...score.packet, dwell: [] }, geometry)).toEqual(
      motionPlan(score.packet, geometry),
    );
  });
});

it('samples a parabolic flight with a lower return arc at exact times', () => {
  const arc = (start: number, from: number, to: number, height: number) =>
    Array.from({ length: 30 }, (_, index) => {
      const t = index / 30;
      return { at: start + 2 * t, x: from + (to - from) * t, y: -4 * height * t * (1 - t) };
    });
  const { ball } = motionScore({
    ball: {
      kind: 'keyframes',
      period: 4,
      frames: [...arc(0, 0, 60, 30), ...arc(2, 60, 0, 12), { at: 4 }],
    },
  });
  const { frames } = motionPlan(ball, { ...geometry, opacity: 0.6 });
  expect(frames[15]).toMatchObject({ offset: 0.25, opacity: 0.6 });
  expect(frames[15]?.transform).toContain('translate(30px, -30px)');
  expect(frames[45]?.transform).toContain('translate(30px, -12px)');
  expect(frames[60]?.transform).toBe(frames[0]?.transform);
});

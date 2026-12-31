import { motionScore } from '@basic/components';

export const MOTION_EXAMPLE_SCORES = motionScore({
  rotate: { kind: 'rotate', period: 36, origin: [50, 50] },
  pulse: { kind: 'pulse', period: 9, peak: { scale: 1.05, opacity: 0.5 } },
  ticker: { kind: 'ticker', speed: 20 },
  sequence: { kind: 'sequence', period: 12, rise: 8 },
  hop: { kind: 'hop', period: 12, stops: 4, height: 20 },
  travel: {
    kind: 'travel',
    period: 8,
    along: 'route',
    fade: 0.1,
    dwell: [{ name: 'crest', at: 0.5, share: 0.25 }],
  },
});

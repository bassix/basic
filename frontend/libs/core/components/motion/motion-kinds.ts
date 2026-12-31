import { type MotionEntry, type Travel } from './motion-score';

/** Measurements are captured once, before playback. No frame loop or layout reads during playback. */
export interface MotionGeometry {
  readonly index: number;
  readonly count: number;
  readonly width: number;
  readonly base?: string;
  readonly opacity?: number;
  readonly origin?: readonly [number, number];
  readonly step?: number;
  readonly groups?: readonly number[];
  readonly path?: Pick<SVGPathElement, 'getTotalLength' | 'getPointAtLength'>;
}
export interface MotionPlan {
  readonly frames: MotionFrame[];
  readonly duration: number;
  readonly delay: number;
}

export interface MotionFrame extends Keyframe {
  transform?: string;
  opacity?: number;
}

export const MOTION_PATH_SAMPLES = 60;
const SCATTER_RATIO = 0.618033988749895;
const HOP_STEPS = 16;

/** Playback and resize detection must measure the same points, including rests between samples. */
export function pathSamples(entry: Travel): Map<number, number> {
  const samples = new Map<number, number>();
  for (let i = 0; i <= MOTION_PATH_SAMPLES; i++) samples.set(i / MOTION_PATH_SAMPLES, 0);
  if (!entry.dwell?.length) return samples;
  for (const point of entry.dwell) samples.set(point.at, point.share);
  return new Map([...samples].sort(([a], [b]) => a - b));
}

export function motionPlan(entry: MotionEntry, geometry: MotionGeometry): MotionPlan {
  const period = entry.kind === 'ticker' ? Math.abs(geometry.width) / entry.speed : entry.period;
  const spread =
    entry.stagger === 'even'
      ? geometry.index / geometry.count
      : entry.stagger === 'scatter'
        ? (geometry.index * SCATTER_RATIO) % 1
        : 0;
  const stagger =
    typeof entry.stagger === 'number' ? entry.stagger * geometry.index : period * spread;
  const base = geometry.base && geometry.base !== 'none' ? `${geometry.base} ` : '';
  const transform = (value: string): string => `${base}${value}`;
  const [x, y] =
    entry.kind === 'rotate'
      ? (entry.origin ?? geometry.origin ?? [0, 0])
      : (geometry.origin ?? [0, 0]);
  const around = (value: string): string =>
    transform(`translate(${x}px, ${y}px) ${value} translate(${-x}px, ${-y}px)`);
  let frames: MotionFrame[];
  switch (entry.kind) {
    case 'keyframes':
      frames = entry.frames.map(frame => ({
        offset: frame.at / period,
        transform: around(
          `translate(${frame.x ?? 0}px, ${frame.y ?? 0}px) scale(${frame.scaleX ?? 1}, ${frame.scaleY ?? 1})`,
        ),
        opacity: (geometry.opacity ?? 1) * (frame.opacity ?? 1),
      }));
      break;
    case 'rotate':
      frames = [{ transform: around('rotate(0deg)') }, { transform: around('rotate(360deg)') }];
      break;
    case 'pulse': {
      const start: MotionFrame = { transform: around('translate(0px, 0px) scale(1)') };
      const peak: MotionFrame = {
        transform: around(
          `translate(${entry.peak.x ?? 0}px, ${entry.peak.y ?? 0}px) scale(${entry.peak.scale ?? 1})`,
        ),
      };
      if (entry.peak.opacity !== undefined) {
        start.opacity = geometry.opacity ?? 1;
        peak.opacity = (geometry.opacity ?? 1) * entry.peak.opacity;
      }
      const share = entry.share ?? 1;
      frames =
        entry.shape === 'ramp'
          ? [
              { ...start, offset: 0 },
              { ...peak, offset: share },
              { ...peak, offset: 1 },
            ]
          : [
              { ...start, offset: 0 },
              { ...peak, offset: share * (entry.attack ?? 0.5) },
              { ...start, offset: share },
              { ...start, offset: 1 },
            ];
      break;
    }
    case 'ticker':
      frames = [
        { transform: transform('translateX(0px)') },
        { transform: transform(`translateX(${-geometry.width}px)`) },
      ];
      break;
    case 'sequence': {
      const groups = geometry.groups ?? [1];
      const group = Math.max(0, groups.indexOf(geometry.step ?? 1));
      const begin = group / groups.length;
      const end = (group + 1) / groups.length;
      const reveal = (end - begin) * ((geometry.index + 1) / (geometry.count + 1)) * 0.4;
      frames = [
        { opacity: 0, transform: transform(`translateY(${entry.rise ?? 8}px)`), offset: 0 },
        { opacity: 0, offset: begin },
        {
          opacity: geometry.opacity ?? 1,
          transform: transform('translateY(0px)'),
          offset: begin + reveal,
        },
        { opacity: geometry.opacity ?? 1, offset: end - (end - begin) * 0.1 },
        { opacity: 0, offset: end },
        { opacity: 0, offset: 1 },
      ];
      break;
    }
    case 'hop': {
      frames = [];
      const share = entry.share ?? 0.4;
      const squash = entry.squash ?? 0.8;
      for (let stop = 0; stop < entry.stops; stop++) {
        const position = (t: number, scale: number): string => {
          const angle = ((stop + t) * 2 * Math.PI) / entry.stops;
          // Parabolic lift slows to zero at the original apex, 1.25 times the radius.
          const radius = entry.height * (1 + t * (1 - t));
          const x = Math.sin(angle) * radius;
          const y = entry.height - Math.cos(angle) * radius;
          return around(`translate(${x}px, ${y}px) scaleY(${scale})`);
        };
        frames.push({ offset: stop / entry.stops, transform: position(0, squash) });
        for (let step = 0; step < HOP_STEPS; step++) {
          const t = step / HOP_STEPS;
          const scale = 1 - Math.max(0, 2 * t - 1) * (1 - squash);
          frames.push({
            offset: (stop + 1 - share * (1 - t)) / entry.stops,
            transform: position(t, scale),
          });
        }
      }
      frames.push({
        offset: 1,
        transform: around(`translate(0px, 0px) scaleY(${squash})`),
      });
      break;
    }
    case 'travel': {
      const path = geometry.path;
      if (!path)
        throw new Error(`Motion travel: along limit is one measurable SVG path (${entry.along})`);
      const length = path.getTotalLength();
      const first = path.getPointAtLength(0);
      const fade = entry.fade ?? 0.1;
      const moving = 1 - (entry.dwell ?? []).reduce((sum, point) => sum + point.share, 0);
      let rested = 0;
      frames = [];
      for (const [progress, share] of pathSamples(entry)) {
        const point = path.getPointAtLength(progress * length);
        const opacity = fade === 0 ? 1 : Math.min(1, progress / fade, (1 - progress) / fade);
        const frame = {
          offset: progress * moving + rested,
          transform: transform(`translate(${point.x - first.x}px, ${point.y - first.y}px)`),
          opacity: opacity * (geometry.opacity ?? 1),
        };
        frames.push(frame);
        if (share) {
          rested += share;
          frames.push({ ...frame, offset: progress * moving + rested });
        }
      }
      break;
    }
  }
  return { frames, duration: period * 1000, delay: (stagger - (entry.offset ?? 0)) * 1000 };
}

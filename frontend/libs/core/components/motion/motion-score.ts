/** Artwork values live beside the drawing; these limits belong to the starter (R-93-31). */
export const MOTION_LIMITS = Object.freeze({
  minPeriod: 1,
  maxPeriod: 240,
  parts: 64,
  nodes: 400,
  visibleParts: 96,
  runtimeBytes: 12_000,
  displacement: 400,
  speed: 400,
  stops: 24,
  frames: 121,
});

/** The framed control: its place, bx-motion-sign, bx-icon-button, bx-button and the native button with its content. */
export const MOTION_CONTROL_NODES = 11;

interface Timing {
  readonly direction?: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
  readonly curve?: 'standard' | 'decelerate' | 'accelerate' | 'linear' | 'step';
  readonly stagger?: 'none' | 'even' | 'scatter' | number;
  readonly offset?: number;
}
interface Cycle extends Timing {
  readonly period: number;
}
export interface Rotate extends Cycle {
  readonly kind: 'rotate';
  readonly origin?: readonly [number, number];
}
export interface Pulse extends Cycle {
  readonly kind: 'pulse';
  readonly peak: Readonly<{ scale?: number; opacity?: number; x?: number; y?: number }>;
  readonly share?: number;
  readonly attack?: number;
  readonly shape?: 'wave' | 'ramp';
}
export interface Ticker extends Timing {
  readonly kind: 'ticker';
  readonly speed: number;
}
export interface Sequence extends Cycle {
  readonly kind: 'sequence';
  readonly rise?: number;
}
export interface Hop extends Cycle {
  readonly kind: 'hop';
  readonly stops: number;
  readonly height: number;
  readonly share?: number;
  readonly squash?: number;
}
interface Dwell {
  readonly name: string;
  readonly at: number;
  readonly share: number;
}
export interface Travel extends Cycle {
  readonly kind: 'travel';
  readonly along: string;
  readonly fade?: number;
  readonly dwell?: readonly Dwell[];
}
export interface MotionKeyframe {
  /** Seconds from the start of the cycle. */
  readonly at: number;
  readonly x?: number;
  readonly y?: number;
  readonly scaleX?: number;
  readonly scaleY?: number;
  readonly opacity?: number;
}
export interface Keyframes extends Cycle {
  readonly kind: 'keyframes';
  readonly frames: readonly MotionKeyframe[];
}
export type MotionEntry = Rotate | Pulse | Ticker | Sequence | Hop | Travel | Keyframes;
export type MotionScore = Readonly<Record<string, MotionEntry>>;

function limit(entry: string, field: string, value: number, min: number, max: number): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Motion "${entry}": ${field} limit ${min} to ${max}; received ${value}`);
  }
}

function choice(entry: string, field: string, value: string, allowed: readonly string[]): void {
  if (!allowed.includes(value)) {
    throw new Error(`Motion "${entry}": ${field} limited to ${allowed.join(', ')}`);
  }
}

const TIMING_FIELDS = ['kind', 'direction', 'curve', 'stagger', 'offset'];
const KIND_FIELDS: Readonly<Record<MotionEntry['kind'], readonly string[]>> = {
  rotate: ['origin'],
  pulse: ['peak', 'share', 'attack', 'shape'],
  ticker: ['speed'],
  sequence: ['rise'],
  hop: ['stops', 'height', 'share', 'squash'],
  travel: ['along', 'fade', 'dwell'],
  keyframes: ['frames'],
};

function fields(name: string, entry: MotionEntry): void {
  const allowed = [...TIMING_FIELDS, ...KIND_FIELDS[entry.kind]];
  if (entry.kind !== 'ticker') allowed.push('period');
  for (const key of Object.keys(entry)) {
    if (!allowed.includes(key))
      throw new Error(`Motion "${name}": fields limited to ${allowed.join(', ')}; received ${key}`);
  }
  if (entry.kind === 'pulse') {
    for (const key of Object.keys(entry.peak)) {
      choice(name, 'peak fields', key, ['scale', 'opacity', 'x', 'y']);
    }
  }
}

function validateDwell(name: string, dwell: readonly Dwell[]): void {
  if (dwell.length > MOTION_LIMITS.stops)
    throw new Error(
      `Motion "${name}": dwell limit is an array of up to ${MOTION_LIMITS.stops} stops`,
    );
  const names = new Set<string>();
  let previous = -1;
  let total = 0;
  for (const point of dwell) {
    if (!point || typeof point.name !== 'string' || !point.name.trim() || names.has(point.name))
      throw new Error(`Motion "${name}": dwell limited to unique nonempty names`);
    for (const key of Object.keys(point))
      choice(name, 'dwell fields', key, ['name', 'at', 'share']);
    limit(name, 'dwell.at', point.at, 0, 1);
    limit(name, 'dwell.share', point.share, 0, 1);
    total += point.share;
    if (point.at <= previous || point.share === 0 || total >= 1 - Number.EPSILON)
      throw new Error(
        `Motion "${name}": dwell limited to increasing positions and positive shares totalling less than one`,
      );
    previous = point.at;
    names.add(point.name);
  }
}

function validateFrames(name: string, { frames, period }: Keyframes): void {
  limit(name, 'frames', frames.length, 2, MOTION_LIMITS.frames);
  let previous = -1;
  for (const frame of frames) {
    if (!frame || typeof frame !== 'object' || !Object.hasOwn(frame, 'at'))
      throw new Error(`Motion "${name}": frame limited to a timed value`);
    limit(name, 'at', frame.at, 0, period);
    if (frame.at <= previous)
      throw new Error(`Motion "${name}": times limited to increasing seconds`);
    previous = frame.at;
    for (const key of Object.keys(frame)) {
      choice(name, 'frame fields', key, ['at', 'x', 'y', 'scaleX', 'scaleY', 'opacity']);
    }
    limit(name, 'x', frame.x ?? 0, -MOTION_LIMITS.displacement, MOTION_LIMITS.displacement);
    limit(name, 'y', frame.y ?? 0, -MOTION_LIMITS.displacement, MOTION_LIMITS.displacement);
    limit(name, 'scaleX', frame.scaleX ?? 1, 0.5, 1.25);
    limit(name, 'scaleY', frame.scaleY ?? 1, 0.5, 1.25);
    limit(name, 'opacity', frame.opacity ?? 1, 0, 1);
  }
  if (frames[0]?.at !== 0 || previous !== period)
    throw new Error(`Motion "${name}": frame limits are 0 and ${period} seconds`);
}

/** Validate at module load, and freeze a copy so later mutation cannot bypass admission. */
export function motionScore<T extends MotionScore>(score: T): T {
  for (const [name, entry] of Object.entries(score)) {
    choice(name, 'kind', entry.kind, Object.keys(KIND_FIELDS));
    fields(name, entry);
    const period = entry.kind === 'ticker' ? MOTION_LIMITS.maxPeriod : entry.period;
    limit(name, 'period (seconds)', period, MOTION_LIMITS.minPeriod, MOTION_LIMITS.maxPeriod);
    limit(name, 'offset (seconds)', entry.offset ?? 0, 0, period);
    if (typeof entry.stagger === 'number')
      limit(name, 'stagger (seconds)', entry.stagger, 0, period);
    else choice(name, 'stagger', entry.stagger ?? 'none', ['none', 'even', 'scatter']);
    choice(name, 'direction', entry.direction ?? 'normal', [
      'normal',
      'reverse',
      'alternate',
      'alternate-reverse',
    ]);
    choice(name, 'curve', entry.curve ?? 'linear', [
      'standard',
      'decelerate',
      'accelerate',
      'linear',
      'step',
    ]);
    if (
      entry.curve === 'step' &&
      entry.kind !== 'keyframes' &&
      (entry.kind !== 'pulse' || Object.keys(entry.peak).some(k => k !== 'opacity'))
    ) {
      throw new Error(`Motion "${name}": step curve limited to opacity-only pulse or keyframes`);
    }
    if (entry.kind === 'keyframes') {
      if (!Array.isArray(entry.frames))
        throw new Error(`Motion "${name}": frames limited to an array`);
      validateFrames(name, entry);
    }
    if (entry.kind === 'rotate') {
      if (entry.origin && entry.origin.length !== 2)
        throw new Error(`Motion "${name}": origin limit is 2 coordinates`);
      for (const value of entry.origin ?? []) limit(name, 'origin', value, -400, 400);
    }
    if (entry.kind === 'pulse') {
      limit(name, 'peak.scale', entry.peak.scale ?? 1, 0.5, 1.25);
      limit(name, 'peak.opacity', entry.peak.opacity ?? 1, 0, 1);
      limit(name, 'peak.x', entry.peak.x ?? 0, -400, 400);
      limit(name, 'peak.y', entry.peak.y ?? 0, -400, 400);
      limit(name, 'share', entry.share ?? 1, 0.01, 1);
      limit(name, 'attack', entry.attack ?? 0.5, 0.01, 0.99);
      choice(name, 'shape', entry.shape ?? 'wave', ['wave', 'ramp']);
    }
    if (entry.kind === 'ticker') limit(name, 'speed (px/s)', entry.speed, 1, MOTION_LIMITS.speed);
    if (entry.kind === 'sequence')
      limit(name, 'rise', entry.rise ?? 8, 0, MOTION_LIMITS.displacement);
    if (entry.kind === 'hop') {
      limit(name, 'stops', entry.stops, 2, MOTION_LIMITS.stops);
      if (!Number.isInteger(entry.stops))
        throw new Error(`Motion "${name}": stops limit is an integer 2 to 24`);
      limit(name, 'height', entry.height, 0, MOTION_LIMITS.displacement);
      limit(name, 'share', entry.share ?? 0.4, 0.01, 1);
      limit(name, 'squash', entry.squash ?? 0.8, 0.5, 1);
    }
    if (entry.kind === 'travel') {
      if (!entry.along.trim())
        throw new Error(`Motion "${name}": along limit is one named SVG path`);
      limit(name, 'fade', entry.fade ?? 0.1, 0, 0.5);
      if (entry.dwell !== undefined) {
        if (!Array.isArray(entry.dwell))
          throw new Error(`Motion "${name}": dwell limited to an array`);
        validateDwell(name, entry.dwell);
      }
    }
  }
  const entries = Object.entries(score).map(([name, entry]) => {
    const copy = { ...entry };
    if (copy.kind === 'pulse') copy.peak = Object.freeze({ ...copy.peak });
    if (copy.kind === 'rotate' && copy.origin) copy.origin = Object.freeze([...copy.origin]);
    if (copy.kind === 'travel' && copy.dwell)
      copy.dwell = Object.freeze(copy.dwell.map(point => Object.freeze({ ...point })));
    if (copy.kind === 'keyframes')
      copy.frames = Object.freeze(copy.frames.map(frame => Object.freeze({ ...frame })));
    return [name, Object.freeze(copy)];
  });
  return Object.freeze(Object.fromEntries(entries)) as T;
}

export function motionSceneLimit(name: string, field: 'parts' | 'nodes', value: number): void {
  limit(name, field, value, 0, MOTION_LIMITS[field]);
}

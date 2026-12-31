import { type MotionGeometry, motionPlan, pathSamples } from './motion-kinds';
import { motionNodeCount } from './motion-part';
import { type MotionEntry, type MotionScore, motionSceneLimit } from './motion-score';

export interface MotionPlayback {
  update(moving: boolean, still: boolean): void;
  resize(moving: boolean, still: boolean): void;
  destroy(): void;
}

function origin(element: Element): readonly [number, number] {
  if ('getBBox' in element && typeof element.getBBox === 'function') {
    const box = (element as SVGGraphicsElement).getBBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  }
  return [0, 0];
}

/** WAAPI owns the scene clock. All parts start on the same document timeline, with no timer. */
export function playMotion(
  host: HTMLElement,
  parts: readonly Element[],
  score: MotionScore,
): MotionPlayback {
  const entries = Object.entries(score).flatMap(([name, entry]) => {
    const series = parts.filter(part => part.getAttribute('bxMotionPart') === name);
    const groups = entry.kind === 'ticker' ? series.map(part => [part]) : [series];
    return groups.map(group => entryPlayback(host, group, series, name, entry));
  });
  const run = (action: (entry: MotionPlayback) => void): void => {
    try {
      entries.forEach(action);
    } catch (error) {
      entries.forEach(entry => entry.destroy());
      throw error;
    }
  };
  return {
    update: (moving, still) => run(entry => entry.update(moving, still)),
    resize: (moving, still) => run(entry => entry.resize(moving, still)),
    destroy: () => entries.forEach(entry => entry.destroy()),
  };
}

/** Each ticker owns its geometry; the full series still determines stagger and sequence groups. */
function entryPlayback(
  host: HTMLElement,
  parts: readonly Element[],
  series: readonly Element[],
  name: string,
  entry: MotionEntry,
): MotionPlayback {
  const animations: Animation[] = [];
  const copies: Element[] = [];
  const tickerMinimums = new Map<HTMLElement, string>();
  const view = host.ownerDocument.defaultView;
  let measurements: number[] = [];
  let suspended = false;
  const measurable = (): boolean =>
    parts.every(part => {
      const box = part.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    });
  const suspend = (): void => {
    suspended = true;
    for (const animation of animations) {
      if (animation.playState === 'running') animation.pause();
    }
  };
  const measure = (): number[] => {
    const values = parts.flatMap(part =>
      entry.kind === 'ticker'
        ? [part.getBoundingClientRect().width, part.parentElement?.clientWidth ?? 0]
        : [...origin(part)],
    );
    if (entry.kind === 'travel') {
      const path = pathFor(name, entry.along);
      const length = path.getTotalLength();
      for (const progress of pathSamples(entry).keys()) {
        const point = path.getPointAtLength(progress * length);
        values.push(point.x, point.y);
      }
    }
    return values;
  };
  const clear = (): void => {
    for (const animation of animations) animation.cancel();
    for (const copy of copies) copy.remove();
    if (entry.kind === 'ticker') {
      for (const part of parts) part.removeAttribute('data-motion-ticker');
    }
    for (const [part, minimum] of tickerMinimums) {
      if (minimum) part.style.minHeight = minimum;
      else part.style.removeProperty('min-height');
      if (part.style.length === 0) part.removeAttribute('style');
    }
    tickerMinimums.clear();
    animations.length = 0;
    copies.length = 0;
  };
  const create = (): void => {
    try {
      const groups = [
        ...new Set(series.map(part => Number(part.getAttribute('bxMotionStep') ?? 1))),
      ];
      parts.forEach(part => {
        if (entry.kind === 'ticker') {
          // Keep the wrapped authored frame's height when the moving row becomes one line.
          const height = part.getBoundingClientRect().height;
          part.setAttribute('data-motion-ticker', '');
          if (
            part instanceof HTMLElement &&
            height > 0 &&
            part.getBoundingClientRect().height < height
          ) {
            tickerMinimums.set(part, part.style.minHeight);
            const rem =
              Number.parseFloat(
                view?.getComputedStyle(host.ownerDocument.documentElement).fontSize ?? '',
              ) || 16;
            part.style.minHeight = `${height / rem}rem`;
          }
        }
        const style = view?.getComputedStyle(part);
        const width = entry.kind === 'ticker' ? duplicate(name, part) : 0;
        const geometry: MotionGeometry = {
          index: series.indexOf(part),
          count: series.length,
          width,
          base: style?.transform,
          opacity: style?.opacity === '' ? 1 : Number(style?.opacity ?? 1),
          origin: origin(part),
          step: Number(part.getAttribute('bxMotionStep') ?? 1),
          groups,
          path: entry.kind === 'travel' ? pathFor(name, entry.along) : undefined,
        };
        const plan = motionPlan(entry, geometry);
        if (!Number.isFinite(plan.duration) || plan.duration < 1000 || plan.duration > 240_000) {
          throw new Error(`Motion "${name}": measured period limit 1 to 240 seconds`);
        }
        const curve = easing(entry, style);
        const frames = plan.frames.map(frame => ({ ...frame, easing: curve }));
        const animation = part.animate(frames, {
          duration: plan.duration,
          delay: plan.delay,
          iterations: Infinity,
          direction: entry.direction ?? 'normal',
        });
        animation.pause();
        animation.currentTime = 0;
        animations.push(animation);
      });
      motionSceneLimit('scene including ticker copies', 'nodes', motionNodeCount(host));
      measurements = measure();
    } catch (error) {
      clear();
      throw error;
    }
  };
  const duplicate = (name: string, part: Element): number => {
    const originals = Array.from(part.children);
    const width = part.getBoundingClientRect().width;
    if (!originals.length)
      throw new Error(`Motion "${name}": ticker limit is at least one child element`);
    const copyNodes = originals.reduce(
      (total, element) => total + 1 + element.querySelectorAll('*').length,
      0,
    );
    const append = (): void => {
      motionSceneLimit(name, 'nodes', motionNodeCount(host) + copyNodes);
      for (const original of originals) {
        const copy = original.cloneNode(true) as HTMLElement;
        copy.setAttribute('aria-hidden', 'true');
        copy.setAttribute('inert', '');
        for (const node of [copy, ...Array.from(copy.querySelectorAll('*'))]) {
          node.removeAttribute('id');
          node.removeAttribute('bxMotionPart');
          node.removeAttribute('bxMotionStep');
        }
        part.append(copy);
        copies.push(copy);
      }
    };
    append();
    const first = originals[0];
    const copy = copies.at(-originals.length);
    const distance =
      first && copy
        ? copy.getBoundingClientRect().left - first.getBoundingClientRect().left
        : width;
    const span = distance === 0 ? width : distance;
    const repeats =
      span === 0
        ? 1
        : Math.max(1, Math.ceil((part.parentElement?.clientWidth ?? 0) / Math.abs(span)));
    for (let group = 1; group < repeats; group++) append();
    return span;
  };
  const pathFor = (name: string, along: string): SVGPathElement => {
    const paths = Array.from(host.querySelectorAll('path[bxMotionPath]')).filter(
      path => path.getAttribute('bxMotionPath') === along && path.closest('bx-motion') === host,
    );
    const path = paths[0];
    if (paths.length !== 1 || !path || !('getTotalLength' in path)) {
      throw new Error(`Motion "${name}": along limit is one measurable SVG path (${along})`);
    }
    return path as SVGPathElement;
  };
  return {
    resize(moving, still): void {
      if (still) return;
      if (!measurable()) {
        suspend();
        return;
      }
      if (!animations.length) {
        this.update(moving, still);
        return;
      }
      const next = measure();
      if (!suspended && next.every((value, index) => value === measurements[index])) return;
      const elapsed = animations[0]?.currentTime ?? 0;
      clear();
      create();
      suspended = false;
      for (const animation of animations) animation.currentTime = elapsed;
      this.update(moving, still);
    },
    update(moving, still): void {
      if (still) {
        clear();
        suspended = false;
        return;
      }
      if (!measurable()) {
        suspend();
        return;
      }
      if (suspended && animations.length) {
        this.resize(moving, still);
        return;
      }
      if (!animations.length && !moving) return;
      if (!animations.length) create();
      suspended = false;
      const clock = host.ownerDocument.timeline?.currentTime;
      for (const animation of animations) {
        if (moving && animation.playState !== 'running') {
          const elapsed = Number(animation.currentTime ?? 0);
          animation.play();
          if (clock !== null && clock !== undefined) animation.startTime = Number(clock) - elapsed;
        } else if (!moving && animation.playState === 'running') animation.pause();
      }
    },
    destroy: clear,
  };
}

function easing(entry: MotionEntry, style?: CSSStyleDeclaration): string {
  if (entry.curve === 'step') return 'steps(1, end)';
  if (!entry.curve || entry.curve === 'linear') return 'linear';
  const value = style?.getPropertyValue(`--bx-ease-${entry.curve}`).trim();
  return value === '' || value === undefined ? 'linear' : value;
}

import { MOTION_CONTROL_NODES, type MotionScore, motionSceneLimit } from './motion-score';

export function motionNodeCount(host: HTMLElement): number {
  const controls = host.querySelectorAll(':scope > .controls, :scope > .controls *').length;
  return host.querySelectorAll('*').length + Math.max(0, MOTION_CONTROL_NODES - controls);
}

/** Static attributes also work in server HTML and before the wrapper is upgraded to bx-motion. */
export function motionParts(host: HTMLElement, score: MotionScore, decorative: boolean): Element[] {
  const owned = (element: Element): boolean => element.closest('bx-motion') === host;
  const parts = Array.from(host.querySelectorAll('[bxMotionPart]')).filter(owned);
  motionSceneLimit('scene', 'parts', parts.length);
  motionSceneLimit('scene', 'nodes', motionNodeCount(host));
  const parent = host.parentElement;
  const header = parent?.closest('header');
  const pageHeader = header && !header.closest('article, aside, main, nav, section');
  if (pageHeader || parent?.closest('bx-motion, [role="banner"], nav, form, bx-admin-layout')) {
    throw new Error(
      'Motion "scene": location limited to public content outside the page header, navigation and forms',
    );
  }
  for (const part of parts) {
    const name = part.getAttribute('bxMotionPart') ?? '';
    if (!Object.hasOwn(score, name))
      throw new Error(`Motion "${name}": part limited to a named score entry`);
    if (score[name]?.kind === 'sequence') {
      const step = Number(part.getAttribute('bxMotionStep') ?? 1);
      if (!Number.isInteger(step) || step < 1) {
        throw new Error(`Motion "${name}": step limit is a positive integer`);
      }
    }
    if (part.parentElement?.closest('[bxMotionPart]')?.closest('bx-motion') === host) {
      throw new Error(`Motion "${name}": limit one moving entry per element branch`);
    }
  }
  const content = host.querySelector('[data-motion-content]');
  if (decorative && content?.textContent?.trim()) {
    throw new Error('Motion "scene": decorative text limit is 0; use a labelled scene for text');
  }
  return parts;
}

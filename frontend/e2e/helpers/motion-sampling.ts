/** Runs in the page: sample actual keyframe changes, including pulses shorter than a fixed grid. */
export function hasChangingMotion(element: Element): boolean {
  const animations = element
    .getAnimations({ subtree: true })
    .filter(animation => animation.effect?.getTiming().iterations === Infinity);
  return animations.every(animation => {
    const effect = animation.effect as KeyframeEffect;
    const target = effect.target;
    if (!(target instanceof Element)) return false;
    const elapsed = animation.currentTime;
    const timing = effect.getTiming();
    const duration = Number(timing.duration);
    const offsets = effect.getKeyframes().map(frame => frame.computedOffset);
    const phases = new Set(offsets);
    for (let index = 1; index < offsets.length; index++) {
      phases.add((Number(offsets[index - 1]) + Number(offsets[index])) / 2);
    }
    const states = new Set<string>();
    animation.pause();
    try {
      for (const phase of phases) {
        // Advance whole iterations until local time is nonnegative, preserving positive stagger delays.
        const time = duration * phase + (timing.delay ?? 0);
        const iteration = Math.max(0, Math.ceil(-time / duration));
        animation.currentTime = time + duration * iteration;
        const style = getComputedStyle(target);
        states.add(`${style.transform}/${style.opacity}`);
      }
    } finally {
      animation.currentTime = elapsed;
      animation.play();
    }
    return states.size > 1;
  });
}

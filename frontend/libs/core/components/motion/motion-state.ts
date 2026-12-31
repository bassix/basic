import { DOCUMENT } from '@angular/common';
import {
  ErrorHandler,
  Injectable,
  afterRenderEffect,
  inject,
  signal,
  untracked,
} from '@angular/core';

import { MOTION_LIMITS, motionSceneLimit } from './motion-score';

/** Who shows the control that pauses the motion; described at the input of `bx-motion`. */
export type MotionControl = 'page' | 'strip' | 'overlay' | 'none';

interface Scene {
  readonly count: number;
  readonly control: MotionControl;
  readonly update: (moving: boolean, still: boolean) => void;
  readonly resize?: () => void;
  visible: boolean;
  /** The place of the sign is on the screen, below the header. */
  reachable: boolean;
  /** Has been on the screen, moving or not. */
  seen: boolean;
  started: boolean;
  playback: 'still' | 'ready' | 'refused';
}

/** Of the sign that has to be in sight; a browser may round a little of a whole one away. */
const WHOLE = 0.9;

/** The place of the sign in a scene that leaves it to the page; see `motion.html`. */
const cornerOf = (scene: Element): Element | null =>
  scene.querySelector(':scope > [data-motion-corner]');

const sameElements = (a: ReadonlySet<Element>, b: ReadonlySet<Element>): boolean =>
  a.size === b.size && [...a].every(element => b.has(element));

/**
 * Whether the visitor paused, for all scenes and for the whole visit, in memory only; with shared intersection and
 * geometry observers and preference subscriptions.
 */
@Injectable({ providedIn: 'root' })
export class MotionState {
  public readonly paused = signal(false);
  public readonly pageControls = signal(0);
  public readonly available = signal(false);
  /** The scenes that show a control now: those with one of their own, and the one that carries the sign of the page. */
  public readonly controls = signal<ReadonlySet<Element>>(new Set(), { equal: sameElements });
  private readonly document = inject(DOCUMENT);
  private readonly scenes = new Map<Element, Scene>();
  private observer?: IntersectionObserver;
  private corners?: IntersectionObserver;
  private clearance = '';
  private sizes?: ResizeObserver;
  private attributes?: MutationObserver;
  private dispose?: () => void;
  private still = true;
  private carrier: Element | null = null;

  public toggle(): void {
    this.paused.update(value => !value);
    this.refresh();
  }

  public registerPageControl(): () => void {
    this.pageControls.update(count => count + 1);
    return () => this.pageControls.update(count => count - 1);
  }

  public register(
    element: Element,
    count: number,
    update: Scene['update'],
    resize?: () => void,
    control: MotionControl = 'page',
  ): () => void {
    if (this.scenes.has(element)) throw new Error('Motion: scene already registered');
    if (this.scenes.size === 0) this.listen();
    this.scenes.set(element, {
      count,
      control,
      update,
      resize,
      visible: false,
      reachable: false,
      seen: false,
      started: false,
      playback: 'still',
    });
    this.observer?.observe(element);
    this.observeCorners();
    this.observeGeometry(element);
    this.refresh();
    const corner = cornerOf(element);
    return () => {
      this.observer?.unobserve(element);
      if (corner) this.corners?.unobserve(corner);
      this.scenes.delete(element);
      if (this.scenes.size === 0) {
        this.dispose?.();
        this.available.set(false);
        this.placeControls();
      } else {
        this.sizes?.disconnect();
        this.attributes?.disconnect();
        for (const host of this.scenes.keys()) this.observeGeometry(host);
        this.refresh();
      }
    };
  }

  /** A scene that refused to play has nothing to pause and shows no control until it plays after all. */
  public report(element: Element, playback: Scene['playback']): void {
    const scene = this.scenes.get(element);
    if (!scene) return;
    scene.playback = playback;
    this.placeControls();
  }

  /**
   * Where something moves, and also where nothing has moved yet because the visitor paused on another page: they must
   * be able to resume. A control that was pressed stays while the scene is getting ready. A scene that leaves its sign
   * to the page can have one without showing it.
   */
  public hasControl(element: Element): boolean {
    const scene = this.scenes.get(element);
    if (!scene || this.still || scene.playback === 'refused') return false;
    return (
      scene.playback === 'ready' ||
      (this.paused() && scene.seen) ||
      (scene.started && this.controls().has(element))
    );
  }

  private observeGeometry(element: Element): void {
    for (const part of [element, ...Array.from(element.querySelectorAll('[bxMotionPart]'))]) {
      this.sizes?.observe(part);
    }
    const options = {
      attributes: true,
      attributeFilter: [
        'class',
        'style',
        'hidden',
        'open',
        'x',
        'y',
        'cx',
        'cy',
        'r',
        'rx',
        'ry',
        'width',
        'height',
        'd',
        'points',
        'transform',
        'viewBox',
      ],
    };
    this.attributes?.observe(element, { ...options, subtree: true });
    // Ancestor visibility can change without a scene leaving the viewport.
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      this.attributes?.observe(parent, options);
    }
  }

  /** A page has one header, so the first corner says for all of them how much of the screen it covers. */
  private observeCorners(): void {
    const view = this.document.defaultView;
    const corners = [...this.scenes.keys()].flatMap(scene => cornerOf(scene) ?? []);
    const [first] = corners;
    if (!view || !this.observer || !first) return;
    const clearance = view.getComputedStyle(first).scrollMarginTop || '0px';
    if (!this.corners || clearance !== this.clearance) {
      this.clearance = clearance;
      this.corners?.disconnect();
      this.corners = new view.IntersectionObserver(
        entries => {
          for (const { target, intersectionRatio } of entries) {
            const scene = target.parentElement && this.scenes.get(target.parentElement);
            if (scene) scene.reachable = intersectionRatio >= WHOLE;
          }
          this.placeControls();
        },
        { rootMargin: `-${clearance} 0px 0px`, threshold: WHOLE },
      );
    }
    for (const corner of corners) this.corners.observe(corner);
  }

  private listen(): void {
    const view = this.document.defaultView;
    if (!view?.matchMedia || !view.IntersectionObserver) return;
    const reduced = view.matchMedia('(prefers-reduced-motion: reduce)');
    const forced = view.matchMedia('(forced-colors: active)');
    const print = view.matchMedia('print');
    let printing = false;
    const preferences = (): void => {
      this.still = reduced.matches || forced.matches || print.matches || printing;
      this.refresh();
    };
    const beforePrint = (): void => {
      printing = true;
      preferences();
    };
    const afterPrint = (): void => {
      printing = false;
      preferences();
    };
    const visibility = (): void => this.refresh();
    let focusFrame: number | undefined;
    // The sign stayed with its scene for the keyboard; once the focus has gone on it can go to what moves.
    const focusOut = (event: FocusEvent): void => {
      if (focusFrame !== undefined || !this.carrier?.contains(event.target as Node | null)) return;
      focusFrame = view.requestAnimationFrame(() => {
        focusFrame = undefined;
        this.placeControls();
      });
    };
    let resizeFrame: number | undefined;
    const resize = (): void => {
      if (resizeFrame !== undefined) return;
      resizeFrame = view.requestAnimationFrame(() => {
        resizeFrame = undefined;
        this.observeCorners();
        for (const scene of this.scenes.values()) scene.resize?.();
      });
    };
    this.sizes = view.ResizeObserver ? new view.ResizeObserver(resize) : undefined;
    this.attributes = new view.MutationObserver(resize);
    this.observer = new view.IntersectionObserver(entries => {
      for (const entry of entries) {
        const scene = this.scenes.get(entry.target);
        if (scene) {
          if (!scene.visible && entry.isIntersecting) scene.resize?.();
          scene.visible = entry.isIntersecting;
        }
      }
      this.refresh();
    });
    for (const query of [reduced, forced, print]) query.addEventListener('change', preferences);
    this.document.addEventListener('visibilitychange', visibility);
    this.document.addEventListener('focusout', focusOut);
    view.addEventListener('beforeprint', beforePrint);
    view.addEventListener('afterprint', afterPrint);
    view.addEventListener('resize', resize);
    preferences();
    this.dispose = () => {
      this.observer?.disconnect();
      this.corners?.disconnect();
      this.corners = undefined;
      this.sizes?.disconnect();
      this.attributes?.disconnect();
      for (const query of [reduced, forced, print])
        query.removeEventListener('change', preferences);
      this.document.removeEventListener('visibilitychange', visibility);
      this.document.removeEventListener('focusout', focusOut);
      view.removeEventListener('beforeprint', beforePrint);
      view.removeEventListener('afterprint', afterPrint);
      view.removeEventListener('resize', resize);
      if (resizeFrame !== undefined) view.cancelAnimationFrame(resizeFrame);
      if (focusFrame !== undefined) view.cancelAnimationFrame(focusFrame);
    };
  }

  private refresh(): void {
    let used = 0;
    for (const scene of this.scenes.values()) {
      const admitted = scene.visible && used + scene.count <= MOTION_LIMITS.visibleParts;
      const moving = admitted && !this.still && !this.paused() && !this.document.hidden;
      if (admitted) {
        used += scene.count;
        scene.seen = true;
      }
      if (moving) scene.started = true;
      scene.update(moving, this.still || !scene.started);
    }
    this.available.set(
      !this.still &&
        [...this.scenes.values()].some(scene => scene.started || (this.paused() && scene.seen)),
    );
    this.placeControls();
  }

  private placeControls(): void {
    const shown = new Set<Element>();
    const page: Element[] = [];
    for (const [element, scene] of this.scenes) {
      if (scene.control === 'none' || !this.hasControl(element)) continue;
      if (scene.control === 'page') page.push(element);
      else shown.add(element);
    }
    this.carrier = this.chooseCarrier(page);
    if (this.carrier) shown.add(this.carrier);
    this.controls.set(shown);
  }

  /**
   * One sign for the page. It stays with its scene while its place there is on the screen below the header, or while it
   * has the keyboard focus; else the next scene with its place in sight takes it. Without one, every scene is just
   * coming in or going out, and the sign waits in the first of them. A click also gives the focus, but nobody who works
   * with the mouse needs the sign to wait.
   */
  private chooseCarrier(page: Element[]): Element | null {
    const reachable = (element: Element): boolean => this.scenes.get(element)?.reachable === true;
    const onScreen = (element: Element): boolean => this.scenes.get(element)?.visible === true;
    const kept = page.find(element => element === this.carrier);
    const active = this.document.activeElement;
    const reading = kept?.contains(active) === true && active?.matches(':focus-visible') === true;
    if (kept && (reachable(kept) || reading)) return kept;
    page.sort((a, b) => (a.compareDocumentPosition(b) & a.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const next = page.find(reachable);
    if (next) return next;
    return kept && onScreen(kept) ? kept : (page.find(onScreen) ?? kept ?? page[0] ?? null);
  }
}

/** Call in a component injection context. A page pause sign must accompany project playback. */
export function registerMotionScene(
  element: HTMLElement,
  count: number,
  update: (moving: boolean, still: boolean) => void,
  resize?: () => void,
): () => void {
  motionSceneLimit('project', 'parts', count);
  if (!Number.isInteger(count) || count === 0)
    throw new Error('Motion: expected a positive part count');
  const state = inject(MotionState);
  const errors = inject(ErrorHandler);
  // A project callback must not interrupt pause or still updates for the rest of the page.
  const notify = (callback: () => void): void => {
    try {
      callback();
    } catch (error) {
      errors.handleError(error);
    }
  };
  const change = (moving: boolean, still: boolean): void => notify(() => update(moving, still));
  const measure = resize ? (): void => notify(resize) : undefined;
  const registration = afterRenderEffect(onCleanup => {
    if (!state.pageControls()) {
      untracked(() => change(false, true));
      return;
    }
    motionSceneLimit('project', 'nodes', element.querySelectorAll('*').length);
    const release = untracked(() => state.register(element, count, change, measure, 'none'));
    onCleanup(() => {
      release();
      change(false, true);
    });
  });
  return () => registration.destroy();
}

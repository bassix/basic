/**
 * A stand-in for `IntersectionObserver` in jsdom, which has none: it records what is observed and lets a spec report
 * intersections by hand. `install()` replaces the global one and returns the function that removes it again; the
 * observers created since are in `created`, in creation order.
 */
export class FakeIntersectionObserver {
  public static created: FakeIntersectionObserver[] = [];

  public readonly targets: Element[] = [];
  public disconnected = false;

  constructor(
    private readonly callback: IntersectionObserverCallback,
    public readonly options: IntersectionObserverInit,
  ) {
    FakeIntersectionObserver.created.push(this);
  }

  public static install(): () => void {
    FakeIntersectionObserver.created = [];
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      configurable: true,
      value: FakeIntersectionObserver,
      writable: true,
    });

    return () => {
      Reflect.deleteProperty(globalThis, 'IntersectionObserver');
    };
  }

  public observe(target: Element): void {
    this.targets.push(target);
  }

  public disconnect(): void {
    this.disconnected = true;
  }

  public unobserve(target: Element): void {
    const index = this.targets.indexOf(target);
    if (index >= 0) this.targets.splice(index, 1);
  }

  /** Reports observed elements by id: `true` is fully visible, `false` is gone, a number is the visible share. */
  public report(states: Record<string, boolean | number>): void {
    const entries = Object.entries(states).map(([id, state]) => {
      const ratio = typeof state === 'number' ? state : state ? 1 : 0;

      return {
        intersectionRatio: ratio,
        isIntersecting: ratio > 0,
        target: this.targets.find(target => target.id === id),
      } as IntersectionObserverEntry;
    });

    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

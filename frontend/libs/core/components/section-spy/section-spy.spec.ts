import { FakeIntersectionObserver } from '../../testing/intersection-observer';

import { spySections } from './section-spy';

const IDS = ['one', 'two', 'three', 'four'];

let restore: () => void;
let elements: HTMLElement[];
let reported: string[];

let spies: ReturnType<typeof spySections>[];

function start(): ReturnType<typeof spySections> {
  const spy = spySections(window, elements, id => reported.push(id));

  spies.push(spy);

  return spy;
}

// the observer of what has passed is created first, the one of the visible area second
const passed = (): FakeIntersectionObserver => {
  const observer = FakeIntersectionObserver.created.at(-2);

  if (observer === undefined) {
    throw new Error('no observer of passed sections');
  }

  return observer;
};
const area = (): FakeIntersectionObserver => {
  const observer = FakeIntersectionObserver.created.at(-1);

  if (observer === undefined) {
    throw new Error('no area observer');
  }

  return observer;
};

beforeEach(() => {
  restore = FakeIntersectionObserver.install();
  reported = [];
  spies = [];
  elements = IDS.map(id => {
    const element = document.createElement('section');

    element.id = id;
    element.style.scrollMarginTop = '80px';
    document.body.append(element);

    return element;
  });
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  spies.forEach(spy => spy.stop());
  restore();
  document.body.replaceChildren();
});

describe('spySections', () => {
  it('ends the visible area above the content below the last section, so a tall window does not mark the last one', () => {
    const height = jest
      .spyOn(document.documentElement, 'scrollHeight', 'get')
      .mockReturnValue(3000);

    const [, , , four] = elements as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];

    jest.spyOn(four, 'getBoundingClientRect').mockReturnValue({ bottom: 2600 } as DOMRect);

    try {
      start();

      // 400 px of footer below the last section: fully visible above it only at the end of the page
      expect(area().options.rootMargin).toBe('-80px 0px -400px 0px');
    } finally {
      height.mockRestore();
    }
  });

  it('watches what began above a line under the sticky bars and the visible area, never the scroll event', () => {
    const scroll = jest.spyOn(window, 'addEventListener');

    start();

    expect(FakeIntersectionObserver.created).toHaveLength(2);
    expect(passed().options.rootMargin).toMatch(/^1000000px 0px -\d+px 0px$/);
    expect(area().options.rootMargin).toBe('-80px 0px 0px 0px');
    expect(passed().targets).toEqual(elements);
    expect(scroll.mock.calls.map(([type]) => type)).not.toContain('scroll');
  });

  it('reports the last section in page order that has passed the line, also after a jump over others', () => {
    start();
    passed().report({ one: true });
    passed().report({ two: true });

    expect(reported.at(-1)).toBe('two');

    passed().report({ three: true, four: true });

    expect(reported.at(-1)).toBe('four');
  });

  it('takes the order of the document, not the order in which the sections are listed', () => {
    const [one, two, three, four] = elements as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];

    spies.push(spySections(window, [four, one, three, two], id => reported.push(id)));
    passed().report({ three: true, two: true });
    area().report({ four: 1 });

    expect(reported.at(-1)).toBe('four');

    area().report({ four: 0 });

    expect(reported.at(-1)).toBe('three');
  });

  it('goes back to the section before when one lies below the line again', () => {
    start();
    passed().report({ one: true, two: true });
    passed().report({ two: false });

    expect(reported.at(-1)).toBe('one');
  });

  it('marks the first section again above it, also after a jump from the end of the page to the top', () => {
    start();
    area().report({ four: 1 });

    expect(reported.at(-1)).toBe('four');

    const [one] = elements as [HTMLElement];

    jest.spyOn(one, 'getBoundingClientRect').mockReturnValue({ top: 300 } as DOMRect);
    area().report({ four: 0 });

    expect(reported.at(-1)).toBe('one');
  });

  it('marks the last section once it is fully visible, even when it never passes the line', () => {
    start();
    passed().report({ two: true });
    area().report({ four: 1 });

    expect(reported.at(-1)).toBe('four');

    area().report({ four: 0.5 });

    expect(reported.at(-1)).toBe('two');
  });

  it('keeps the first section when the page shows all of them at once, and follows a jump', () => {
    const [one] = elements as [HTMLElement];

    jest.spyOn(one, 'getBoundingClientRect').mockReturnValue({ top: 300 } as DOMRect);
    const spy = start();

    area().report({ one: 1, two: 1, three: 1, four: 1 });

    expect(reported.at(-1)).toBe('one');

    spy.pin('three');
    area().report({ four: 1 });

    expect(reported.at(-1)).toBe('three');
  });

  it('prefers the section of the fragment at the page end when it is visible below the line', () => {
    window.history.replaceState(null, '', '/#three');
    start();
    passed().report({ two: true });
    area().report({ three: true });
    area().report({ four: 1 });

    expect(reported.at(-1)).toBe('three');

    area().report({ three: false });

    expect(reported.at(-1)).toBe('four');
  });

  it('marks a pinned section at once and prefers it at the page end', () => {
    const spy = start();

    passed().report({ one: true });
    spy.pin('three');

    expect(reported.at(-1)).toBe('three');

    area().report({ three: true });
    area().report({ four: 1 });

    expect(reported.at(-1)).toBe('three');
  });

  it('uses fresh visibility reports after a resize', () => {
    start();
    passed().report({ two: true });
    area().report({ four: 1 });

    expect(reported.at(-1)).toBe('four');

    window.dispatchEvent(new Event('resize'));
    passed().report({ two: true });

    expect(reported.at(-1)).toBe('two');

    area().report({ four: 0.5 });

    expect(reported.at(-1)).toBe('two');

    area().report({ four: 1 });

    expect(reported.at(-1)).toBe('four');
  });

  it('preserves the pinned section across a resize until it is reported visible again', () => {
    const spy = start();

    passed().report({ two: true });
    spy.pin('three');
    area().report({ four: 1 });

    expect(reported.at(-1)).toBe('four');

    window.dispatchEvent(new Event('resize'));
    passed().report({ two: true });

    expect(reported.at(-1)).toBe('two');

    area().report({ three: true, four: 1 });

    expect(reported.at(-1)).toBe('three');
  });

  it('starts again on a resize and ends with stop', () => {
    const spy = start();
    const first = FakeIntersectionObserver.created.slice();

    window.dispatchEvent(new Event('resize'));

    expect(first.every(observer => observer.disconnected)).toBe(true);
    expect(FakeIntersectionObserver.created).toHaveLength(4);

    spy.stop();
    window.dispatchEvent(new Event('resize'));

    expect(FakeIntersectionObserver.created).toHaveLength(4);
    expect(FakeIntersectionObserver.created.every(observer => observer.disconnected)).toBe(true);
  });

  it('counts the last section as fully visible only from an intersection ratio of 0.95', () => {
    start();
    passed().report({ two: true });

    area().report({ four: 0.949 });

    expect(reported.at(-1)).toBe('two');

    area().report({ four: 0.95 });

    expect(reported.at(-1)).toBe('four');

    area().report({ four: 0.949 });

    expect(reported.at(-1)).toBe('two');
  });

  it('creates no observer and reports nothing without a target', () => {
    elements = [];

    const spy = start();

    expect(FakeIntersectionObserver.created).toHaveLength(0);
    expect(reported).toEqual([]);

    window.dispatchEvent(new Event('resize'));

    expect(FakeIntersectionObserver.created).toHaveLength(0);
    expect(reported).toEqual([]);

    expect(() => spy.stop()).not.toThrow();
  });

  it('pins without an IntersectionObserver and stays silent on a resize', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver');

    try {
      Object.defineProperty(globalThis, 'IntersectionObserver', {
        configurable: true,
        value: undefined,
        writable: true,
      });

      const spy = start();

      expect(FakeIntersectionObserver.created).toHaveLength(0);
      expect(reported).toEqual([]);

      spy.pin('three');

      expect(reported).toEqual(['three']);

      window.dispatchEvent(new Event('resize'));

      expect(reported).toEqual(['three']);

      spy.stop();
    } finally {
      if (descriptor === undefined) {
        Reflect.deleteProperty(globalThis, 'IntersectionObserver');
      } else {
        Object.defineProperty(globalThis, 'IntersectionObserver', descriptor);
      }
    }
  });

  it('recalculates the line from the current viewport and the scroll margin on resize', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'innerHeight');

    try {
      Object.defineProperty(window, 'innerHeight', {
        configurable: true,
        value: 1000,
        writable: true,
      });
      start();

      expect(passed().options.rootMargin).toBe('1000000px 0px -690px 0px');

      const first = FakeIntersectionObserver.created.slice();

      expect(first).toHaveLength(2);

      window.innerHeight = 1200;
      elements.forEach(element => {
        element.style.scrollMarginTop = '120px';
      });

      window.dispatchEvent(new Event('resize'));

      expect(first.every(observer => observer.disconnected)).toBe(true);

      const replacements = FakeIntersectionObserver.created.slice(2);

      expect(replacements).toHaveLength(2);
      replacements.forEach(observer => {
        expect(observer.targets).toEqual(elements);
      });
      expect(passed().options.rootMargin).toBe('1000000px 0px -810px 0px');
    } finally {
      if (descriptor === undefined) {
        Reflect.deleteProperty(window, 'innerHeight');
      } else {
        Object.defineProperty(window, 'innerHeight', descriptor);
      }
    }
  });
});

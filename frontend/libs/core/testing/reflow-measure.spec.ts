import { measureReflow } from './reflow-measure';

const pseudoWidths = new Map<Element, { before?: string; after?: string }>();

beforeEach(() => {
  const computedStyle = window.getComputedStyle.bind(window);
  // JSDOM has no pseudo-element layout; provide computed widths explicitly for diagnostic tests.
  jest.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    if (!pseudo) return computedStyle(element);
    const style = document.createElement('span').style;
    const widths = pseudoWidths.get(element);
    style.width = (pseudo === '::before' ? widths?.before : widths?.after) ?? 'auto';
    return style;
  });
});

function fixtureElement(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`Missing fixture element: ${selector}`);
  return element;
}

function geometry(element: Element, width: number, scrollWidth = width, left = 0): void {
  Object.defineProperties(element, {
    clientWidth: { configurable: true, value: width },
    scrollWidth: { configurable: true, value: scrollWidth },
  });
  jest.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: left,
    y: 0,
    left,
    top: 0,
    right: left + width,
    bottom: 40,
    width,
    height: 40,
    toJSON: () => ({}),
  });
}

afterEach(() => {
  document.body.replaceChildren();
  pseudoWidths.clear();
  jest.restoreAllMocks();
});

it('reports the deepest box outside the viewport even when its ancestor has a larger scrollWidth', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
  geometry(document.documentElement, 320, 901);
  document.body.innerHTML =
    '<main><p>Short</p><div><a class="contact value">Long value</a></div><aside>Hidden</aside><pre><code>Local scroll</code></pre></main>';
  const main = fixtureElement('main');
  const container = fixtureElement('div');
  const link = fixtureElement('a');
  const hidden = fixtureElement('aside');
  geometry(main, 320, 1200);
  geometry(container, 320, 1100);
  geometry(link, 200, 901, 250);
  geometry(hidden, 1500);
  hidden.style.visibility = 'hidden';
  const pre = fixtureElement('pre');
  geometry(pre, 200, 2000);
  pre.style.overflowX = 'auto';
  geometry(fixtureElement('code'), 2000);
  link.style.whiteSpace = 'nowrap';
  link.style.overflowWrap = 'normal';

  const measured = measureReflow(document.documentElement);
  expect(measured).toMatchObject({
    scrollWidth: 901,
    innerWidth: 320,
    deepest: {
      selector:
        'html:nth-of-type(1) > body:nth-of-type(1) > main:nth-of-type(1) > div:nth-of-type(1) > a:nth-of-type(1)',
      tag: 'a',
      classes: 'contact value',
      scrollWidth: 901,
      clientWidth: 200,
      text: 'Long value',
      whiteSpace: 'nowrap',
      overflowWrap: 'normal',
    },
  });
  expect(document.querySelector(measured.deepest?.selector ?? '')).toBe(link);
});

it('leaves a fitting page unflagged even when a local scrolling region has wide content', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
  geometry(document.documentElement, 320);
  document.body.innerHTML = '<pre>Locally scrolling code</pre>';
  geometry(fixtureElement('pre'), 200, 900);
  expect(measureReflow(document.documentElement)).toMatchObject({
    scrollWidth: 320,
    innerWidth: 320,
    deepest: null,
  });
});

it('includes the first 80 text characters and chooses the widest conversation child by box width', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
  document.body.innerHTML = '<section><div><p></p><span>Widest</span></div></section>';
  const root = fixtureElement('section');
  const paragraph = fixtureElement('p');
  paragraph.textContent = 'long-token'.repeat(20);
  geometry(root, 280, 600);
  geometry(fixtureElement('div'), 280, 600);
  geometry(paragraph, 100, 900, -20);
  geometry(fixtureElement('span'), 300);
  const measured = measureReflow(root);
  expect(measured.deepest).toMatchObject({
    tag: 'p',
    clientWidth: 100,
    scrollWidth: 900,
    text: 'long-token'.repeat(8),
  });
  expect(measured.widestChild).toMatchObject({ tag: 'span', text: 'Widest' });
});

it('ignores a locally overflowing wrapper whose box stays within the viewport', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
  document.body.innerHTML = '<article><p>Fits</p></article>';
  geometry(document.documentElement, 320, 901);
  geometry(fixtureElement('article'), 320, 901);
  geometry(fixtureElement('p'), 200);
  expect(measureReflow(document.documentElement).deepest).toBeNull();
  expect(measureReflow(document.documentElement).overflowing).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ tag: 'article', right: 320, scrollWidth: 901, clientWidth: 320 }),
    ]),
  );
});

it('ranks all boxes by their right edge, including hidden, clipped, positioned and transformed elements', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
  document.body.innerHTML =
    '<section><a class="hidden">Hidden</a><p>Absolute</p><aside>Fixed</aside><span>Transformed</span><i>Fifth</i><b>Sixth</b></section>';
  const section = fixtureElement('section');
  geometry(section, 300);
  section.style.overflowX = 'hidden';
  const tags = ['a', 'p', 'aside', 'span', 'i', 'b'];
  for (const [index, tag] of tags.entries()) geometry(fixtureElement(tag), 1000 - index * 10);
  fixtureElement('a').style.visibility = 'hidden';
  fixtureElement('p').style.position = 'absolute';
  fixtureElement('aside').style.position = 'fixed';
  fixtureElement('span').style.transform = 'translateX(500px)';
  const measured = measureReflow(section);
  expect(measured.deepest).toBeNull();
  expect(measured.overflowing.map(element => element.tag)).toEqual([
    'a',
    'p',
    'aside',
    'span',
    'i',
  ]);
  expect(measured.overflowing).toEqual([
    expect.objectContaining({ classes: 'hidden', visibility: 'hidden', right: 1000 }),
    expect.objectContaining({ position: 'absolute', right: 990 }),
    expect.objectContaining({ position: 'fixed', right: 980 }),
    expect.objectContaining({ transform: 'translateX(500px)', right: 970 }),
    expect.objectContaining({ right: 960 }),
  ]);
});

it('reports pseudo-element widths and local scroll overflow even when every rectangle fits', () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
  document.body.innerHTML = '<section><a></a><p>Scroll</p><aside>Not displayed</aside></section>';
  const section = fixtureElement('section');
  const link = fixtureElement('a');
  link.textContent = 'x'.repeat(100);
  geometry(section, 300, 901);
  geometry(link, 300);
  geometry(fixtureElement('p'), 300, 700);
  geometry(fixtureElement('aside'), 0, 650);
  fixtureElement('aside').style.display = 'none';
  pseudoWidths.set(link, { before: '901px', after: '450px' });
  const measured = measureReflow(section);
  expect(measured.deepest).toBeNull();
  expect(measured.overflowing).toEqual([
    expect.objectContaining({ tag: 'section', scrollWidth: 901 }),
    expect.objectContaining({
      tag: 'a',
      beforeWidth: '901px',
      afterWidth: '450px',
      text: 'x'.repeat(60),
    }),
    expect.objectContaining({ tag: 'p', scrollWidth: 700 }),
    expect.objectContaining({ tag: 'aside', display: 'none', scrollWidth: 650 }),
  ]);
});

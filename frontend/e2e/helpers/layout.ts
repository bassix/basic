/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Locator, type Page, type Request, expect } from '@playwright/test';

import { withAdminDefaults } from '../../libs/core/basics/admin-defaults';
import { type TokenBase } from '../../libs/core/basics/types';
import { legalFrameFailures, publicFrameFailures } from '../../libs/core/testing/layout-measure';

import { ROOT } from './native';

// The layout measurement (#400): what the browser draws, read against the frame tokens of `design/tokens.json`
// (layout.gutter, contentMaxWidth, contentMaxWidthLarge, readingMeasure, scale, admin; breakpoints.2xl, .3xl, .lg,
// .xl). The expectations are computed here from the tokens, not read back from the page, so a changed width, gutter or
// edge in the page fails the test instead of moving the expectation with it.

export const VIEWPORT_HEIGHT = 900;

// A token file may leave out the admin layer (issue 2070): the build then uses the starter's values, and so does the
// measurement, through the same function.
const TOKENS = withAdminDefaults(
  JSON.parse(readFileSync(join(ROOT, 'design', 'tokens.json'), 'utf8')) as TokenBase,
);
const { breakpoints, layout } = TOKENS;
const BASE_FONT = 16;
/** Pixels of tolerance for sub-pixel layout (the fluid gutter is 4vw). */
const TOLERANCE = 1;

/** What the tokens say about one viewport width, in CSS pixels. */
export interface Expected {
  /** Pixels of one rem: the root font size grows from `layout.scale.from` to `layout.scale.to` (4K proportional). */
  readonly rem: number;
  readonly gutter: number;
  readonly adminGutter: number;
  readonly minGutter: number;
  /** The width of the content column of the public frame. */
  readonly content: number;
  /** The width the content area takes next to a sidebar of `sidebar` pixels, minus both gutters. */
  readonly area: (sidebar: number) => number;
  /** The admin form width (`layout.admin.formWidth`, in rem). */
  readonly form: number;
  /**
   * The admin column of header row and content next to a sidebar of `sidebar` pixels (issue 560): the room, at most
   * `layout.admin.workspaceWidth`, unless that sets it in by more than `layout.admin.insetMax` on each side.
   */
  readonly column: (sidebar: number) => number;
  /** The most the admin column is set in from the gutter on each side. */
  readonly insetMax: number;
}

export function expectedFor(width: number): Expected {
  const { from, to, max } = layout.scale;
  const rem = Math.min(
    (BASE_FONT * max) / 100,
    Math.max(
      BASE_FONT,
      BASE_FONT + ((width - from) * ((max - 100) / 100) * BASE_FONT) / (to - from),
    ),
  );
  const gutter = Math.min(
    Math.max((width * layout.gutter.fluid) / 100, (layout.gutter.min / 16) * rem),
    (layout.gutter.max / 16) * rem,
  );
  const wide = width >= (breakpoints['2xl'] ?? 0);
  const px = (value: number): number => (value / 16) * rem;
  const adminGutter = px(
    width < (breakpoints['md'] ?? 0) ? layout.admin.gutter.compact : layout.admin.gutter.default,
  );
  const area = (sidebar: number): number => width - sidebar - 2 * adminGutter;
  const maxContent = ((wide ? layout.contentMaxWidthLarge : layout.contentMaxWidth) / 16) * rem;

  return {
    rem,
    gutter,
    adminGutter,
    minGutter: (layout.gutter.min / 16) * rem,
    content: Math.min(maxContent, width - 2 * gutter),
    area,
    form: px(layout.admin.formWidth),
    column: sidebar =>
      Math.min(
        Math.max(area(sidebar), 0),
        Math.max(px(layout.admin.workspaceWidth), area(sidebar) - 2 * px(layout.admin.insetMax)),
      ),
    insetMax: px(layout.admin.insetMax),
  };
}

/** The width of the admin sidebar: none below lg, the rail from lg, the full sidebar from xl (`layout.admin`). */
export function sidebarWidth(width: number, rem: number): number {
  const px = (value: number): number => (value / 16) * rem;

  return width >= (breakpoints['xl'] ?? 0)
    ? px(layout.admin.sidebarWidth)
    : width >= (breakpoints['lg'] ?? 0)
      ? px(layout.admin.railWidth)
      : 0;
}

export interface TextLine {
  readonly where: string;
  readonly width: number;
  /** 68ch in the font of that text, in pixels. */
  readonly measure: number;
}

/**
 * Runs in the page: the widest rendered line of every running text in `scope`, with the reading measure of its font.
 * A line is every box of text (text nodes, also inside links and emphasis) that shares a vertical position, from its
 * leftmost to its rightmost edge, so inline markup cannot split a long line into short fragments.
 */
export const measureLines = ([scope, measureCh]: readonly [string, number]): TextLine[] => {
  const lines: TextLine[] = [];
  // the components the text belongs to, outermost first
  const owner = (element: Element): string => {
    const path: string[] = [];

    for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
      if (parent.tagName.toLowerCase().startsWith('bx-'))
        path.unshift(parent.tagName.toLowerCase());
    }

    return path.join(' ');
  };

  for (const element of document.querySelectorAll(`${scope} :is(p, li, dd, blockquote)`)) {
    const style = getComputedStyle(element);

    if (style.display === 'none' || style.visibility === 'hidden') continue;

    // Decision 1355 (stakeholder, 2026-11-17): text fills its container outside blog and news article bodies. The
    // lead of a page head fills its column; only the head of a post (`data-measure`) keeps the reading measure.
    if (element.matches('.lead') && element.closest('bx-page-head:not([data-measure])')) continue;

    // the boxes of the text itself (a block child of the element would report its own, wider box)
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const containers = new Map<
      Element,
      { top: number; bottom: number; left: number; right: number }[]
    >();

    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if ((node.textContent ?? '').trim() === '') continue;

      // the box that lays the text out: inline markup (links, emphasis) belongs to its parent's lines, while a cell
      // or item of a row is a line of its own
      let container = node.parentElement;

      while (
        container !== null &&
        container !== element &&
        getComputedStyle(container).display === 'inline'
      ) {
        container = container.parentElement;
      }

      const rendered = containers.get(container ?? element) ?? [];
      const range = document.createRange();

      containers.set(container ?? element, rendered);
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        const middle = (rect.top + rect.bottom) / 2;
        const line = rendered.find(entry => middle >= entry.top && middle <= entry.bottom);

        if (line === undefined) {
          rendered.push({ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right });
        } else {
          line.left = Math.min(line.left, rect.left);
          line.right = Math.max(line.right, rect.right);
        }
      }
    }

    const widest = Math.max(
      0,
      ...[...containers.values()].flatMap(rendered => rendered.map(line => line.right - line.left)),
    );
    const probe = document.createElement('span');

    probe.style.cssText = `position:absolute;visibility:hidden;width:${measureCh}ch;`;
    element.append(probe);

    const measure = probe.getBoundingClientRect().width;

    probe.remove();
    if (widest > 0) {
      lines.push({
        where: `${owner(element)} ${element.tagName.toLowerCase()} "${(element.textContent ?? '').trim().slice(0, 40)}"`,
        width: widest,
        measure,
      });
    }
  }

  return lines;
};

interface Placed {
  readonly where: string;
  readonly kind: 'full' | 'content' | 'reading';
  readonly left: number;
  readonly right: number;
}

interface Frame {
  readonly left: number;
  readonly right: number;
}

export interface PublicMeasure {
  readonly width: number;
  readonly scrollWidth: number;
  readonly header: Frame | null;
  readonly main: Frame | null;
  readonly footer: Frame | null;
  readonly placed: Placed[];
  /** Horizontal padding of what sits directly in the frame of the header and the footer: no gutter of its own. */
  readonly insets: {
    readonly where: string;
    readonly padding: number;
    readonly left: number;
    readonly right: number;
  }[];
}

/** Runs in the page: the content edges of the three frames of a public page and where its columns put children. */
export const measurePublicPage = (): PublicMeasure => {
  // the real shell of the page, not an example of one inside the style guide
  const SHELL = 'bx-public-layout > bx-public-shell';
  const edges = (frame: Element | null): Frame | null => {
    if (frame === null) return null;

    const tracks = getComputedStyle(frame)
      .gridTemplateColumns.replace(/\[[^\]]*\]/g, ' ')
      .split(/\s+/)
      .filter(track => track !== '')
      .map(track => Number.parseFloat(track));
    const box = frame.getBoundingClientRect();

    return tracks.length === 4 && tracks.every(Number.isFinite)
      ? { left: box.left + (tracks[0] ?? 0), right: box.right - (tracks[3] ?? 0) }
      : null;
  };
  const kindOf = (style: CSSStyleDeclaration): Placed['kind'] | null => {
    const start = style.gridColumnStart;
    const end = style.gridColumnEnd;

    // the computed value names the column (`content`) or its lines (`content-start`), depending on how it was set
    const line = (name: string, value: string): boolean =>
      value === name || value === `${name}-start` || value === `${name}-end`;

    if (line('full', start) && line('full', end)) return 'full';
    if (line('content', start) && line('content', end)) return 'content';
    if (line('content', start) && end === 'reading-end') return 'reading';

    return null;
  };
  const placed: Placed[] = [];
  const walk = (frame: Element, depth: number): void => {
    for (const child of frame.children) {
      const style = getComputedStyle(child);
      const box = child.getBoundingClientRect();

      if (style.display === 'none' || box.width === 0 || style.position === 'fixed') continue;

      const kind = kindOf(style);
      const where = `${child.tagName.toLowerCase()}${child.className ? `.${String(child.className).split(' ')[0]}` : ''}`;

      if (kind !== null) placed.push({ where, kind, left: box.left, right: box.right });
      // a child that hands the tracks on: its own children sit in the columns of the page frame
      // (the resolved value of a subgrid is `subgrid []...`, not the pixel tracks of its parent)
      if (
        depth < 4 &&
        style.display === 'grid' &&
        style.gridTemplateColumns.startsWith('subgrid')
      ) {
        walk(child, depth + 1);
      }
    }
  };
  const main = document.querySelector(`${SHELL} > main > bx-page-frame`);
  const insets: PublicMeasure['insets'] = [];

  for (const selector of [
    `${SHELL} > bx-public-header header bx-page-frame`,
    `${SHELL} > bx-public-footer > footer > bx-page-frame`,
  ]) {
    for (const child of document.querySelector(selector)?.children ?? []) {
      const style = getComputedStyle(child);

      insets.push({
        where: `${selector.includes('footer') ? 'footer' : 'header'} ${child.tagName.toLowerCase()}`,
        padding: Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight),
        left: child.getBoundingClientRect().left,
        right: child.getBoundingClientRect().right,
      });
    }
  }

  if (main !== null) walk(main, 0);

  return {
    width: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    header: edges(document.querySelector(`${SHELL} > bx-public-header header bx-page-frame`)),
    main: edges(main),
    footer: edges(document.querySelector(`${SHELL} > bx-public-footer > footer > bx-page-frame`)),
    placed,
    insets,
  };
};

/** The groups of assertions: a known failure names the groups it excuses, every other group stays blocking. */
export type Check = 'scroll' | 'frame' | 'lines';

export interface Scope {
  /** Assert everything but these (a page with a known failure). */
  readonly skip?: readonly Check[];
  /** Assert only these (the test that the known failure is still there). */
  readonly only?: readonly Check[];
  /**
   * Running text that is known to exceed the reading measure, named by a part of its description (tag and start of
   * the text): excused from the line check; with `only` set, only these lines are asserted. Every other line stays
   * blocking.
   */
  readonly excuse?: readonly string[];
}

/** Whether a line of text is asserted: all but the excused ones, or (known-failure test) only the excused ones. */
const lineSelected = (line: TextLine, scope: Scope): boolean => {
  const excused = scope.excuse?.some(part => line.where.includes(part)) === true;

  return scope.only === undefined ? !excused : excused;
};

const enabled =
  (scope: Scope) =>
  (check: Check): boolean =>
    scope.skip?.includes(check) !== true &&
    (scope.only === undefined || scope.only.includes(check));

const inFlight = new WeakMap<Page, Set<Request>>();

/**
 * Tracks the API requests of the page that have not finished; call it before the first navigation of a test. A
 * navigation of the page forgets the requests of the page it leaves (an aborted request is not always reported).
 */
export function watchRequests(page: Page): void {
  if (inFlight.has(page)) return;

  const open = new Set<Request>();
  const isApi = (request: Request): boolean => new URL(request.url()).pathname.includes('/api/');
  const done = (request: Request): void => {
    open.delete(request);
  };

  inFlight.set(page, open);
  page.on('request', request => {
    if (isApi(request)) open.add(request);
  });
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) open.clear();
  });
}

/**
 * Waits until the page has its content: the fonts are in, no API request is open, no loading state is shown (option
 * `loadingStates`, for the admin) and the document height is the same for 300 ms (or three animation frames with
 * `animationFrames`). The admin pages fetch their data after the first paint, and the form or list that arrives later
 * must be measured, not the loading state in front of it.
 */
export async function settled(
  page: Page,
  options: { loadingStates?: boolean; animationFrames?: boolean } = {},
): Promise<void> {
  watchRequests(page);
  await page.evaluate(() => document.fonts.ready);

  const open = inFlight.get(page);
  let last = -1;
  let steady = 0;

  await expect
    .poll(
      async () => {
        const { height, loading } = await page.evaluate(
          async ({ loadingStates, animationFrames }) => {
            if (animationFrames) {
              await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
            }
            return {
              height: document.documentElement.scrollHeight,
              // admin pages show a `.loading` status in front of their data; the style guide shows loading examples
              loading: loadingStates
                ? document.querySelectorAll('main .loading, main [aria-busy="true"]').length
                : 0,
            };
          },
          options,
        );

        steady = height === last && loading === 0 && (open?.size ?? 0) === 0 ? steady + 1 : 0;
        last = height;

        return steady;
      },
      {
        message: 'the page has its content',
        intervals: [options.animationFrames ? 0 : 100],
        timeout: 20_000,
      },
    )
    .toBeGreaterThanOrEqual(3);
}

/** Asserts the public frame of the page open in `page`, at its current viewport; every failure names the page. */
export async function expectPublicFrame(
  page: Page,
  label: string,
  scope: Scope = {},
): Promise<void> {
  const on = enabled(scope);
  const width = page.viewportSize()?.width ?? 0;
  const expected = expectedFor(width);
  const measureCh = layout.readingMeasure;
  const measure = await page.evaluate(measurePublicPage);
  // only the body of a blog or news article keeps the reading measure (decision 1355, issue 1411)
  const lines = await page.evaluate(measureLines, [
    'main [data-article-measure]',
    measureCh,
  ] as const);
  const at = `${label} at ${width}px`;

  if (on('scroll')) {
    expect.soft(measure.scrollWidth, `${at}: horizontal scrolling`).toBeLessThanOrEqual(width);
  }
  if (on('frame')) {
    expect.soft(publicFrameFailures(measure, expected, width), `${at}: public frame`).toEqual([]);
  }
  if (on('frame')) {
    const legal = page.locator('main bx-legal-page bx-legal-layout');

    if ((await legal.count()) > 0) {
      const inner = await legal.evaluate(host => {
        const article = host.querySelector('article.legal');
        const main = article?.querySelector('.main');
        if (!article || !main) throw new Error('Missing legal document columns');
        const bounds = (node: Element): Frame => {
          const { left, right } = node.getBoundingClientRect();
          return { left, right };
        };

        return {
          indexed: article.classList.contains('with-index'),
          main: bounds(main),
          blocks: [
            ...main.querySelectorAll(
              ':scope > .intro, :scope > .text, bx-rich-text .body > :is(p, ul, ol, dl, blockquote, table), :scope > bx-alert',
            ),
          ].map(bounds),
        };
      });
      // the legal text stands in the centred page column of the head (the instruction of 2026-11-11 replaces the
      // full content width); a section index stands in the margin beside it from xl and does not move the column
      const column = Math.min(
        (layout.pageColumnWidth / BASE_FONT) * expected.rem,
        width - 2 * expected.gutter,
      );
      const left = (width - column) / 2;
      const right = (width + column) / 2;

      expect
        .soft(legalFrameFailures(inner.main, inner.blocks, { left, right }), `${at}: legal frame`)
        .toEqual([]);
    }
  }
  if (on('lines')) {
    // Stakeholder decision #659 (2026-11-05) replaces #626's reading cap only for legal documents.
    // Decision of 2026-11-18: style guide text fills its block at every length.
    for (const line of lines.filter(
      entry =>
        !entry.where.includes('bx-legal-page ') &&
        !entry.where.includes('bx-styleguide-') &&
        lineSelected(entry, scope),
    )) {
      expect
        .soft(line.width, `${at}: line length of ${line.where} (reading measure ${line.measure}px)`)
        .toBeLessThanOrEqual(line.measure + TOLERANCE);
    }
  }
}

/** How far past the reading measure a known failure may run (agreed for the entries of #400). */
const KNOWN_OVERRUN = 1.8;

/**
 * Asserts that every excused text of a known failure is there and still runs past the reading measure (hard
 * assertions: a text that was fixed or has changed fails the test, and the entry has to go).
 */
export async function expectExcusedLines(
  page: Page,
  label: string,
  excuse: readonly string[],
): Promise<void> {
  const width = page.viewportSize()?.width ?? 0;
  const lines = await page.evaluate(measureLines, ['main', layout.readingMeasure] as const);

  for (const part of excuse) {
    const found = lines.filter(line => line.where.includes(part));

    expect(found.length, `${label} at ${width}px: the known text ${part} is there`).toBeGreaterThan(
      0,
    );
    for (const line of found) {
      expect(
        line.width,
        `${label} at ${width}px: ${line.where} still exceeds the reading measure ${line.measure}px`,
      ).toBeGreaterThan(line.measure + TOLERANCE);
      // bounded: the known text may not get wider than it is today (at most 1.8 times the measure)
      expect(
        line.width,
        `${label} at ${width}px: ${line.where} grew beyond ${KNOWN_OVERRUN} times the reading measure`,
      ).toBeLessThanOrEqual(line.measure * KNOWN_OVERRUN);
    }
  }
}

export interface AdminMeasure {
  readonly width: number;
  readonly scrollWidth: number;
  readonly mode: string | null;
  readonly sidebar: number;
  readonly headerRow: Frame | null;
  readonly content: Frame | null;
  /** The left edge of the page heading and of the first step of the breadcrumb that is drawn. */
  readonly heading: Frame | null;
  readonly crumbs: Frame | null;
  readonly phoneTitle: Frame | null;
  readonly website: Frame | null;
  /** The menu button of the phone toolbar (below lg) and the height of the header. */
  readonly menu: Frame | null;
  readonly header: number;
  /** What the page puts in the column (task actions, tabs, lists, forms, the save bar), by its tag and class. */
  readonly blocks: Block[];
  /** The task actions of the page: its toolbar, its area tabs and the save bar of a form (not those inside a card). */
  readonly actions: Block[];
  readonly media: {
    readonly explorer: Frame | null;
    readonly content: Frame | null;
    readonly collection: Frame | null;
    readonly inspector: boolean;
  } | null;
  /** The sign-in pages: the card. */
  readonly card: Frame | null;
  /** The reading measure in the font of the content column, in pixels. */
  readonly measure: number;
}

interface Block extends Frame {
  readonly container?: Frame;
  readonly where: string;
  readonly top: number;
  readonly bottom: number;
}

/** Runs in the page: the edges of the admin frame (header row, content, sidebar) or of the card of a sign-in page. */
const measureAdminPage = (measureCh: number): AdminMeasure => {
  const mediaFooter = 'bx-media-browser .collection > bx-pagination > .footer';
  const operatorLayout = 'bx-admin-operator .layout';
  // The approved pagination pattern (style guide, Pagination, "Page size and totals"): one row "Items per page |
  // range | page navigation". A row that carries the page-size control is measured as one block; its navigation sits
  // inside the row and is no block of its own. A pagination without that control keeps its navigation as the block.
  const sizedRow = 'bx-pagination > .footer:has(.page-size)';
  const frameOf = (element: Element | null | undefined): Frame | null => {
    const box = element?.getBoundingClientRect();

    return box === undefined || box.width === 0 ? null : { left: box.left, right: box.right };
  };
  const edges = (selector: string): Frame | null => frameOf(document.querySelector(selector));
  const sidebar = document.querySelector('.sidebar')?.getBoundingClientRect();
  const column = document.querySelector('main .content');
  const probe = document.createElement('span');

  probe.style.cssText = `position:absolute;visibility:hidden;width:${measureCh}ch;`;
  column?.append(probe);

  const measure = probe.getBoundingClientRect().width;

  probe.remove();

  // the routed page is the element after the outlet; its own children are the blocks it lays out in the column
  const routed = column?.querySelector(':scope > router-outlet + *');
  const blocksOf = (elements: Iterable<Element>): Block[] =>
    [...elements].flatMap(child => {
      const style = getComputedStyle(child);
      // The KPI host has no box. Its sections are the dashboard's grid items.
      if (child.matches('bx-admin-kpis') && style.display === 'contents') {
        return blocksOf(child.children);
      }
      const box = child.getBoundingClientRect();

      return box.width === 0 ||
        child.tagName === 'ROUTER-OUTLET' ||
        ['fixed', 'absolute'].includes(style.position)
        ? []
        : [
            {
              where: `${child.parentElement?.tagName.toLowerCase()} > ${child.tagName.toLowerCase()}${child.classList[0] ? `.${child.classList[0]}` : ''}`,
              // inside the split of the media browser a bar belongs to its pane (the content right of the folder tree)
              // Only the media collection's footer sits in its pane; every other row is measured against the content.
              // The operator navigation and save bar sit inside the padded Website section.
              container: child.matches(
                `${mediaFooter}, bx-media-browser .explorer-content bx-action-bar, ${operatorLayout} > nav.sections, ${operatorLayout} > form > .actions`,
              )
                ? (frameOf(
                    child.closest(
                      `.collection, .explorer-content, ${operatorLayout} > form, ${operatorLayout}`,
                    ),
                  ) ?? undefined)
                : undefined,
              left: box.left,
              right: box.right,
              top: box.top,
              bottom: box.bottom,
            },
          ];
    });
  const blocks = blocksOf(routed?.children ?? []);
  const actions = blocksOf(
    [
      ...(routed?.querySelectorAll(
        `:is(.toolbar, bx-action-bar, form > .actions, nav, ${mediaFooter}, ${sizedRow})`,
      ) ?? []),
    ].filter(
      element =>
        element.closest('bx-card, section.card, dialog') === null &&
        !element.parentElement?.matches(mediaFooter) &&
        !(element.matches('nav') && element.closest(sizedRow) !== null),
    ),
  );

  return {
    width: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    mode: document.querySelector('.page')?.getAttribute('data-mode') ?? null,
    heading: edges('main .page-header h1'),
    phoneTitle: edges('.header-row .phone-title'),
    website: edges('.header-row .view-website'),
    crumbs: frameOf(
      [...document.querySelectorAll('.header-row .breadcrumbs li')].find(
        step => step.getBoundingClientRect().width > 0,
      ),
    ),
    menu: edges('.header-row .menu'),
    header: document.querySelector('.page > .header')?.getBoundingClientRect().height ?? 0,
    blocks,
    actions,
    media: document.querySelector('bx-media-browser .explorer')
      ? {
          explorer: edges('bx-media-browser .explorer'),
          content: edges('bx-media-browser .explorer-content'),
          collection: edges('bx-media-browser .workspace > .collection'),
          inspector: document.querySelector('bx-media-browser .workspace.with-detail') !== null,
        }
      : null,
    sidebar: sidebar === undefined ? 0 : sidebar.width,
    headerRow: edges('.header-row'),
    content: edges('main .content'),
    card: edges('.shell .card'),
    measure,
  };
};

/** Asserts the admin frame of the page open in `page` (or the sign-in card of a page without the frame). */
export async function expectAdminFrame(
  page: Page,
  label: string,
  scope: Scope = {},
): Promise<void> {
  const on = enabled(scope);
  const width = page.viewportSize()?.width ?? 0;
  const expected = expectedFor(width);
  const measure = await page.evaluate(measureAdminPage, layout.readingMeasure);
  const at = `${label} at ${width}px`;

  if (on('scroll')) {
    expect.soft(measure.scrollWidth, `${at}: horizontal scrolling`).toBeLessThanOrEqual(width);
  }
  if (on('frame')) adminFrame(measure, expected, width, at);
}

function adminFrame(measure: AdminMeasure, expected: Expected, width: number, at: string): void {
  if (measure.content === null || measure.headerRow === null) {
    // sign-in, forgot password and the link pages: a card in the gutter, centred
    const card = measure.card;

    expect.soft(card, `${at}: neither the admin frame nor a sign-in card`).not.toBeNull();
    if (card !== null) {
      expect
        .soft(card.left, `${at}: card gutter`)
        .toBeGreaterThanOrEqual(expected.minGutter - TOLERANCE);
      expect
        .soft(card.left, `${at}: card left edge is the right edge mirrored`)
        .toBeCloseTo(width - card.right, 0);
    }

    return;
  }

  const sidebar = sidebarWidth(width, expected.rem);
  // issue 560: one column for the header row and the content of every page, centred in the room beside the sidebar
  const column = expected.column(sidebar);
  const left = sidebar + expected.adminGutter + (Math.max(expected.area(sidebar), 0) - column) / 2;
  const contentWidth = measure.content.right - measure.content.left;
  const form = Math.min(expected.form, column);

  expect.soft(measure.sidebar, `${at}: sidebar width`).toBeCloseTo(sidebar, -1);
  expect
    .soft(
      measure.content.left,
      `${at}: gutter next to the sidebar (layout.admin.gutter ${expected.adminGutter}px)`,
    )
    .toBeGreaterThanOrEqual(sidebar + expected.adminGutter - TOLERANCE);
  expect
    .soft(
      measure.content.left - sidebar,
      `${at}: gap between the navigation and the content (gutter plus layout.admin.insetMax)`,
    )
    .toBeLessThanOrEqual(expected.adminGutter + expected.insetMax + TOLERANCE);
  expect.soft(measure.content.left, `${at}: left edge of the column`).toBeCloseTo(left, 0);
  expect.soft(measure.headerRow.left, `${at}: left edge of the header row`).toBeCloseTo(left, 0);
  expect
    .soft(measure.headerRow.right, `${at}: right edge of the header row`)
    .toBeCloseTo(left + column, 0);
  // the heading, the breadcrumb and every row of blocks of the page (the first block of a row of cards) start on the
  // left edge of the content
  const rowStart = (block: Block): Frame => ({
    left: Math.min(
      ...measure.blocks
        .filter(other => other === block || (other.top < block.bottom && other.bottom > block.top))
        .map(other => other.left),
    ),
    right: block.right,
  });

  const phone = width < (breakpoints['lg'] ?? 0);
  expect
    .soft(measure.header, `${at}: app bar height`)
    .toBeCloseTo((layout.admin.appBarHeight * expected.rem) / BASE_FONT, 0);
  if (phone) {
    expect.soft(measure.crumbs, `${at}: no phone breadcrumb`).toBeNull();
    expect.soft(measure.website, `${at}: website link lives in the menu`).toBeNull();
    expect.soft(measure.phoneTitle, `${at}: the page identity is drawn`).not.toBeNull();
    if (measure.phoneTitle !== null && measure.menu !== null) {
      expect
        .soft(measure.phoneTitle.left, `${at}: the page identity follows the menu button`)
        .toBeGreaterThanOrEqual(measure.menu.right);
      expect
        .soft(measure.phoneTitle.right, `${at}: the page identity ends inside the content`)
        .toBeLessThanOrEqual(measure.content.right + TOLERANCE);
    }
  } else {
    expect.soft(measure.phoneTitle, `${at}: no duplicate page title`).toBeNull();
    expect.soft(measure.menu, `${at}: no drawer button`).toBeNull();
    expect.soft(measure.website, `${at}: website link in the app bar`).not.toBeNull();
  }
  expect
    .soft(measure.blocks.length, `${at}: the page puts blocks in the column`)
    .toBeGreaterThan(0);
  if (measure.media !== null && measure.actions.some(action => action.container !== undefined)) {
    const media = measure.media;
    expect.soft(media.explorer, `${at}: Media Explorer is drawn`).not.toBeNull();
    expect.soft(media.content, `${at}: Media content is drawn`).not.toBeNull();
    expect.soft(media.collection, `${at}: Media collection is drawn`).not.toBeNull();
    if (media.explorer && media.content && media.collection) {
      const gap = 5 * (TOKENS.space.unit / BASE_FONT) * expected.rem;
      const pageWidth = measure.content.right - measure.content.left;
      // The folder column is the navigator column of the grid: max(aside width, 25% of the pane) (#1772, token
      // grid-template-columns-navigator), no longer a fourth of the width left after three gaps.
      const navigatorWidth = Math.max(
        (layout.asideWidth / BASE_FONT) * expected.rem,
        pageWidth / 4,
      );
      const contentLeft =
        width >= (breakpoints['lg'] ?? 0)
          ? measure.content.left + navigatorWidth + gap
          : measure.content.left;
      const contentRight = measure.content.right;
      const collectionRight =
        media.inspector && width >= (breakpoints['xl'] ?? 0)
          ? contentLeft +
            (contentRight - contentLeft - 4 * (TOKENS.space.unit / BASE_FONT) * expected.rem) / 2
          : contentRight;
      expect
        .soft(media.explorer.left, `${at}: Explorer fills the page from its left edge`)
        .toBeCloseTo(measure.content.left, 0);
      expect
        .soft(media.explorer.right, `${at}: Explorer fills the page to its right edge`)
        .toBeCloseTo(measure.content.right, 0);
      expect
        .soft(media.content.left, `${at}: Media content uses the allocated grid column`)
        .toBeCloseTo(contentLeft, 0);
      expect
        .soft(media.content.right, `${at}: Media content keeps the page right edge`)
        .toBeCloseTo(contentRight, 0);
      expect
        .soft(media.collection.left, `${at}: collection starts at its allocated content edge`)
        .toBeCloseTo(contentLeft, 0);
      expect
        .soft(media.collection.right, `${at}: collection fills its allocated width`)
        .toBeCloseTo(collectionRight, 0);
    }
  }
  for (const [name, edge, container] of [
    ['heading', measure.heading, null],
    phone
      ? (['menu button', measure.menu, null] as const)
      : (['breadcrumb', measure.crumbs, null] as const),
    ...measure.blocks.map(block => [`the row of ${block.where}`, rowStart(block), null] as const),
    ...measure.actions.map(
      action => [`task action ${action.where}`, action, action.container ?? null] as const,
    ),
  ] as const) {
    if (edge === null) {
      expect.soft(edge, `${at}: the ${name} is drawn`).not.toBeNull();
      continue;
    }
    if (container !== null) {
      expect
        .soft(container.left, `${at}: ${name} container starts inside the page`)
        .toBeGreaterThanOrEqual(measure.content.left - TOLERANCE);
      expect
        .soft(container.right, `${at}: ${name} container ends inside the page`)
        .toBeLessThanOrEqual(measure.content.right + TOLERANCE);
      expect
        .soft(container.right - container.left, `${at}: ${name} container has usable width`)
        .toBeGreaterThan(0);
    }
    const content = container ?? measure.content;
    expect
      .soft(Math.abs(edge.left - content.left), `${at}: ${name} starts on its content edge`)
      .toBeLessThanOrEqual(TOLERANCE);
    expect
      .soft(edge.right, `${at}: ${name} ends inside its content`)
      .toBeLessThanOrEqual(content.right + TOLERANCE);
  }
  if (measure.mode === 'workspace' || measure.mode === 'reading') {
    expect.soft(contentWidth, `${at}: workspace content takes the column`).toBeCloseTo(column, 0);
  } else if (measure.mode === 'form') {
    expect.soft(contentWidth, `${at}: form width (layout.admin.formWidth)`).toBeCloseTo(form, 0);
  } else {
    expect.soft(measure.mode, `${at}: page mode`).toMatch(/^(workspace|form|reading)$/);
  }
}

/** The words of a text that stand on more than one line: a label may wrap between its words, never inside one. */
export async function brokenWords(text: Locator): Promise<string[]> {
  return text.evaluate(element => {
    const broken: string[] = [];
    const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = nodes.nextNode(); node !== null; node = nodes.nextNode())
      for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        if (new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size > 1)
          broken.push(word[0]);
      }
    return broken;
  });
}

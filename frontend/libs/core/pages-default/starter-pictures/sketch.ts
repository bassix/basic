import { textWidth, wrap, type Weight } from './text-width.ts';

/** One text, or a title with its explanation in plain words. */
export type Label = string | readonly [title: string, text: string];
export type Labels = Readonly<Record<string, Label>>;

/**
 * What a line or a box says: `starter` is there, `accent` is a decision or a way back, `own` is yours, `planned` is
 * not built yet.
 */
export type Look = 'starter' | 'accent' | 'own' | 'planned';
export type Direction = 'right' | 'down' | 'left';

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly look: string;
  readonly dash?: string;
}

export interface Path {
  readonly d: string;
  readonly look: string;
  readonly dash?: string;
}

export interface Text {
  readonly text: string;
  readonly look: 'title' | 'text' | 'note' | 'digit';
  readonly size: number;
  readonly anchor: 'start' | 'middle' | 'end';
  readonly place: string;
  /** The room this line has; the spec compares it with the width of the text. */
  readonly room: number;
}

/** Everything one arrangement of a diagram consists of, in drawing order. */
export interface Scene {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly Rect[];
  readonly lines: readonly Path[];
  readonly boxes: readonly Rect[];
  readonly texts: readonly Text[];
}

/** A drawn box with the points the lines start and end at. */
export interface Placed {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly centerX: number;
  readonly centerY: number;
}

interface BoxOptions {
  readonly look?: Look;
  readonly height?: number;
  readonly small?: boolean;
}

interface NoteOptions {
  readonly anchor?: Text['anchor'];
  readonly room: number;
  readonly turn?: -90 | 90;
}

const round = (value: number): number => Math.round(value * 10) / 10;
const at = (x: number, y: number): string => `translate(${round(x)} ${round(y)})`;

const DASH = '7 5';
const PAD = 9;
const SIDE = 8;
const HEAD = 11;

const placed = (x: number, y: number, width: number, height: number): Placed => ({
  left: x,
  right: x + width,
  top: y,
  bottom: y + height,
  centerX: x + width / 2,
  centerY: y + height / 2,
});

const HEADS: Record<Direction, string> = {
  right: `l-${HEAD} -6v12z`,
  down: `l-6 -${HEAD}h12z`,
  left: `l${HEAD} -6v12z`,
};

/** Collects the parts of one arrangement. Boxes grow with their text, so every language finds its room. */
export class Sketch {
  private readonly frames: Rect[] = [];
  private readonly lines: Path[] = [];
  private readonly boxes: Rect[] = [];
  private readonly texts: Text[] = [];
  private readonly labels: Labels;
  private readonly width: number;
  private readonly title: number;
  private readonly body: number;

  // written out, because frontend/tools/description-pictures.mjs loads this file without a compiler
  constructor(labels: Labels, width: number, title: number, body: number) {
    this.labels = labels;
    this.width = width;
    this.title = title;
    this.body = body;
  }

  public scene(height: number): Scene {
    const { width, frames, lines, boxes, texts } = this;
    return { width, height: Math.ceil(height), frames, lines, boxes, texts };
  }

  /** The height a box needs for its label at this width. */
  public heightOf(key: string, width: number, small = false): number {
    const { titles, bodies, size } = this.split(key, width, small);
    return Math.round(2 * PAD + titles.length * size * 1.1 + bodies.length * this.body * 1.2);
  }

  public box(key: string, x: number, y: number, width: number, options: BoxOptions = {}): Placed {
    const { look = 'starter', small = false } = options;
    const needed = this.heightOf(key, width, small);
    const height = Math.max(options.height ?? 0, needed);
    this.boxes.push({
      x,
      y,
      width,
      height,
      radius: 10,
      look,
      ...(look === 'planned' && { dash: DASH }),
    });
    this.write(key, x + width / 2, y + (height - needed) / 2 + PAD, width, small);

    return placed(x, y, width, height);
  }

  /** Boxes side by side: equal widths, and all as high as the highest. */
  public row(
    keys: readonly string[],
    x: number,
    y: number,
    width: number,
    options: BoxOptions = {},
  ): readonly Placed[] {
    const gap = 12;
    const each = (width - gap * (keys.length - 1)) / keys.length;
    const height = Math.max(
      options.height ?? 0,
      ...keys.map(key => this.heightOf(key, each, options.small)),
    );

    return keys.map((key, index) =>
      this.box(key, x + index * (each + gap), y, each, { ...options, height }),
    );
  }

  /** A frame around boxes that `draw` places below its heading; it ends below the lowest of them. */
  public frame(
    key: string,
    x: number,
    y: number,
    width: number,
    look: 'group' | 'band' | 'own',
    draw: (inner: { x: number; y: number; width: number }) => number,
    minimum = 0,
  ): Placed {
    const inset = 12;
    const centered = look !== 'group';
    const lines = wrap(this.titleOf(key), width - 2 * inset - 4, this.title, 'semibold');
    lines.forEach((text, index) => {
      this.texts.push({
        text,
        look: 'title',
        size: this.title,
        anchor: centered ? 'middle' : 'start',
        place: at(
          centered ? x + width / 2 : x + inset + 2,
          y + 6 + (index + 0.95) * this.title * 1.1,
        ),
        room: width - 2 * inset,
      });
    });
    const top = y + 14 + lines.length * this.title * 1.1;
    const bottom = Math.max(
      draw({ x: x + inset, y: top, width: width - 2 * inset }) + inset,
      y + minimum,
    );
    this.frames.push({
      ...{ x, y, width, height: bottom - y, radius: 14, look },
      ...(look === 'group' && { dash: DASH }),
    });

    return placed(x, y, width, bottom - y);
  }

  public line(d: string, look: Look = 'starter', dashed = false): void {
    this.lines.push({ d, look, ...(dashed && { dash: DASH }) });
  }

  /** A line that ends in a head at the point given; `d` leads to just before it. */
  public arrow(
    d: string,
    x: number,
    y: number,
    to: Direction,
    look: Look = 'starter',
    dashed = false,
  ): void {
    const end = { down: `V${y - 9}`, left: `H${x + 9}`, right: `H${x - 9}` }[to];
    this.line(d + end, look, dashed);
    this.lines.push({ d: `M${x} ${y}${HEADS[to]}`, look: `head ${look}` });
  }

  /** A way around: from the side of one box out to `x`, up or down, and back into the same side of another. */
  public bypass(
    from: Placed,
    to: Placed,
    x: number,
    radius: number,
    look: Look,
    dashed = false,
  ): void {
    const outward = x < from.left ? -1 : 1;
    const down = to.centerY > from.centerY ? 1 : -1;
    const start = outward < 0 ? from.left : from.right;
    const end = outward < 0 ? to.left - 1 : to.right + 1;
    const [h, v] = [outward * radius, down * radius];
    this.arrow(
      `M${start} ${round(from.centerY)}H${x - h}q${h} 0 ${h} ${v}V${round(to.centerY - v)}q0 ${v} ${-h} ${v}`,
      end,
      round(to.centerY),
      outward < 0 ? 'right' : 'left',
      look,
      dashed,
    );
  }

  /** A numbered circle on the way down. The line stops at it: high contrast shows the circle as an outline only. */
  public step(x: number, top: number, bottom: number, number: number): void {
    const radius = this.title * 0.7;
    const y = (top + bottom) / 2;
    this.line(`M${x} ${top}V${round(y - radius)}M${x} ${round(y + radius)}V${bottom}`);
    this.boxes.push({
      x: x - radius,
      y: y - radius,
      width: 2 * radius,
      height: 2 * radius,
      radius,
      look: 'step',
    });
    this.texts.push({
      text: String(number),
      look: 'digit',
      size: this.title * 0.9,
      anchor: 'middle',
      place: at(x, y + this.title * 0.32),
      room: 2 * radius,
    });
  }

  /** A word beside a line, centred on the height given. */
  public note(key: string, x: number, y: number, options: NoteOptions): void {
    const { anchor = 'start', room, turn } = options;
    const size = this.title * 0.85;
    const text = this.titleOf(key);
    const lines = turn ? [text] : wrap(text, room, size, 'semibold');
    lines.forEach((line, index) => {
      const shift = (index - (lines.length - 1) / 2) * size * 1.15 + size * 0.33;
      this.texts.push({
        text: line,
        look: 'note',
        size,
        anchor: turn ? 'middle' : anchor,
        place: turn ? `${at(x, y)} rotate(${turn}) ${at(0, size * 0.33)}` : at(x, y + shift),
        room,
      });
    });
  }

  /** A shape without text, for the small pages in a diagram. */
  public shape(
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number,
    look: string,
  ): void {
    this.boxes.push({ x, y, width, height, radius, look });
  }

  private titleOf(key: string): string {
    const label = this.labels[key];
    if (label === undefined) throw new Error(`Missing diagram label: ${key}`);
    return typeof label === 'string' ? label : label[0];
  }

  private split(
    key: string,
    width: number,
    small: boolean,
  ): { titles: readonly string[]; bodies: readonly string[]; size: number } {
    const label = this.labels[key];
    const room = width - 2 * SIDE;
    const size = small ? this.title * 0.88 : this.title;
    return {
      size,
      titles: wrap(this.titleOf(key), room, size, 'semibold'),
      bodies: label && typeof label !== 'string' ? wrap(label[1], room, this.body, 'regular') : [],
    };
  }

  private write(key: string, x: number, y: number, width: number, small: boolean): void {
    const { titles, bodies, size } = this.split(key, width, small);
    const put = (
      text: string,
      look: 'title' | 'text',
      baseline: number,
      textSize: number,
    ): void => {
      this.texts.push({
        text,
        look,
        size: textSize,
        anchor: 'middle',
        place: at(x, baseline),
        room: width - 2 * SIDE,
      });
    };
    titles.forEach((text, index) => put(text, 'title', y + (index + 0.8) * size * 1.1, size));
    const below = y + titles.length * size * 1.1;
    bodies.forEach((text, index) =>
      put(text, 'text', below + (index + 0.8) * this.body * 1.2, this.body),
    );
  }
}

/** Whether a line of text is wider than the room it has. */
export function overflows(text: Text): boolean {
  const weight: Weight = text.look === 'text' ? 'regular' : 'semibold';
  return textWidth(text.text, text.size, weight) > text.room + 0.5;
}

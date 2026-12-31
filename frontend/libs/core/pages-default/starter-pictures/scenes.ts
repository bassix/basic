import { type Labels, type Look, type Placed, type Scene, Sketch } from './sketch.ts';

export type DiagramName = 'flow' | 'change' | 'layers' | 'module' | 'project' | 'outlook';
export type Arrangement = 'wide' | 'middle' | 'narrow';

interface Room {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

const PHONE = 350;
const COLUMN = 736;

const phone = (labels: Labels): Sketch => new Sketch(labels, PHONE, 17, 14);
const column = (labels: Labels): Sketch => new Sketch(labels, COLUMN, 17, 14);

const last = (boxes: readonly Placed[]): Placed => {
  const box = boxes.at(-1);
  if (!box) throw new Error('A row of boxes is empty.');
  return box;
};

/** Boxes below each other; answers their places from top to bottom. */
function stack(
  sketch: Sketch,
  keys: readonly string[],
  room: Room,
  gap: number,
  look: Look = 'starter',
): readonly Placed[] {
  const boxes: Placed[] = [];
  let top = room.y;
  for (const key of keys) {
    const box = sketch.box(key, room.x, top, room.width, { look });
    boxes.push(box);
    top = box.bottom + gap;
  }
  return boxes;
}

/** Boxes in rows of `columns`; answers the lowest edge. */
function grid(
  sketch: Sketch,
  keys: readonly string[],
  room: Room,
  columns: number,
  small = true,
): number {
  let top = room.y;
  for (let index = 0; index < keys.length; index += columns) {
    const row = sketch.row(keys.slice(index, index + columns), room.x, top, room.width, {
      small,
    });
    top = last(row).bottom + 8;
  }
  return top - 8;
}

/** Boxes in a row with arrows from one to the next. The arrows are blue: orange is too weak on the orange ground. */
function chain(sketch: Sketch, keys: readonly string[], room: Room, look: Look): readonly Placed[] {
  const gap = 40;
  const each = (room.width - gap * (keys.length - 1)) / keys.length;
  const height = Math.max(...keys.map(key => sketch.heightOf(key, each)));
  const boxes = keys.map((key, index) =>
    sketch.box(key, room.x + index * (each + gap), room.y, each, { height, look }),
  );
  boxes.slice(1).forEach((box, index) => {
    const from = boxes[index];
    if (from) sketch.arrow(`M${from.right} ${box.centerY}`, box.left - 1, box.centerY, 'right');
  });
  return boxes;
}

/** Arrows from each box down to the next one. */
function descend(sketch: Sketch, boxes: readonly Placed[], look: Look = 'starter'): void {
  boxes.slice(1).forEach((box, index) => {
    const from = boxes[index];
    if (from)
      sketch.arrow(`M${from.centerX} ${from.bottom}`, from.centerX, box.top - 1, 'down', look);
  });
}

/** The measures of the widest picture, one set per arrangement; the ways run beside the boxes at the x given. */
const FLOW = {
  wide: {
    ...{ width: 1200, title: 20, body: 16, box: 340, group: 860, gap: 40, radius: 16 },
    ...{ approve: 304, fix: 136, status: 1064 },
  },
  middle: {
    ...{ width: COLUMN, title: 17, body: 14, box: 280, group: 430, gap: 36, radius: 14 },
    ...{ approve: 178, fix: 129, status: 607 },
  },
  narrow: {
    ...{ width: PHONE, title: 17, body: 14, box: 278, group: 278, gap: 36, radius: 11 },
    ...{ approve: 7, fix: 7, status: 343 },
  },
} as const;

/** The way of a change: from the decision through building and checking to the weekly version and your project. */
function flow(labels: Labels, arrangement: Arrangement): Scene {
  const size = FLOW[arrangement];
  const { width, gap, radius } = size;
  const sketch = new Sketch(labels, width, size.title, size.body);
  const center = width / 2;
  let bottom = 2 - gap;

  const single = (key: string, look: Look = 'starter'): Placed => {
    const box = sketch.box(key, center - size.box / 2, bottom + gap, size.box, { look });
    bottom = box.bottom;
    return box;
  };
  const group = (key: string, keys: readonly string[]): Placed => {
    const left = center - size.group / 2;
    const inside = {
      wide: (room: Room) => last(sketch.row(keys, room.x, room.y, room.width)).bottom,
      middle: (room: Room) => grid(sketch, keys, room, 2, false),
      narrow: (room: Room) => last(stack(sketch, keys, room, 6)).bottom,
    }[arrangement];
    const frame = sketch.frame(key, left, bottom + gap, size.group, 'group', inside);
    bottom = frame.bottom;
    return frame;
  };

  const client = single('client');
  const owner = single('owner');
  const build = group('build', ['backend', 'frontend', 'design', 'docs']);
  const change = single('change');
  const checks = group('checks', ['review', 'tests', 'security', 'walk']);
  const merge = single('merge', 'accent');
  const release = single('release');

  [client, owner, build, change, checks, merge].forEach((from, index) => {
    sketch.step(center, from.bottom, from.bottom + gap, index + 1);
  });

  sketch.bypass(client, owner, size.approve, radius, 'starter', true);
  sketch.bypass(checks, build, size.fix, radius, 'accent');
  sketch.bypass(release, owner, size.status, radius, 'starter');
  const between = (client.centerY + owner.centerY) / 2;
  if (arrangement === 'narrow') {
    // on a phone the words of the three ways stand upright in the margin
    const long = checks.centerY - build.centerY - 40;
    sketch.note('approve', 22, between, { room: owner.centerY - client.centerY - 10, turn: -90 });
    sketch.note('fix', 22, change.centerY, { room: long, turn: -90 });
    sketch.note('status', 328, change.centerY, { room: long, turn: 90 });
  } else {
    const margin = size.fix - 14;
    sketch.note('approve', size.approve - 12, between, { anchor: 'end', room: size.approve - 14 });
    sketch.note('fix', size.fix - 12, change.centerY, { anchor: 'end', room: margin });
    sketch.note('status', size.status + 12, change.centerY, { room: margin });
  }

  const top = release.bottom + 29;
  sketch.arrow(`M${center} ${release.bottom}`, center, top - 1, 'down');
  const parts = ['site', 'admin', 'api', 'modules', 'system'];
  const row = (room: Room): number =>
    last(sketch.row(parts, room.x, room.y, room.width, { small: true, height: 42 })).bottom;

  if (arrangement === 'wide') {
    const band = sketch.frame('foundation', 2, top, 896, 'band', row);
    sketch.arrow(`M${band.right} ${band.centerY}`, 933, band.centerY, 'right', 'accent');
    const height = band.bottom - band.top;
    const own = sketch.box('project', 934, band.top, 264, { look: 'own', height });
    return sketch.scene(Math.max(band.bottom, own.bottom) + 2);
  }

  const band = sketch.frame('foundation', 2, top, width - 4, 'band', room => {
    if (arrangement === 'middle') return row(room);
    const site = sketch.box('site', room.x, room.y, room.width, { small: true });
    return grid(sketch, parts.slice(1), { ...room, y: site.bottom + 8 }, 2);
  });
  sketch.arrow(`M${center} ${band.bottom}`, center, band.bottom + 28, 'down', 'accent');
  const own = sketch.box('project', 2, band.bottom + 29, width - 4, { look: 'own', height: 62 });
  return sketch.scene(own.bottom + 2);
}

/** A small page with a form. Before the change nothing follows the button, after it one of two answers does. */
function page(sketch: Sketch, title: string, room: Room, answers: boolean): Placed {
  return sketch.frame(title, room.x, room.y, room.width, answers ? 'own' : 'band', inner => {
    let top = inner.y;
    const part = (share: number, height: number, look: string, gap: number): void => {
      sketch.shape(inner.x, top, inner.width * share, height, 4, look);
      top += height + gap;
    };
    part(0.5, 5, 'bar', 6);
    part(1, 16, 'field', 8);
    part(0.35, 5, 'bar', 6);
    part(1, 30, 'field', 8);
    part(0.45, 16, 'button', 10);
    const { x, width } = inner;
    if (!answers)
      return sketch.box('nothing', x, top, width, { look: 'planned', small: true }).bottom;
    const sent = sketch.box('sent', x, top, width, { small: true });
    return sketch.box('failed', x, sent.bottom + 6, width, { small: true, look: 'accent' }).bottom;
  });
}

/** One wish on its way: the page before, five steps, the page after. */
function change(labels: Labels, wide: boolean): Scene {
  const sketch = wide ? column(labels) : phone(labels);
  const steps = ['task', 'draft', 'build', 'check', 'publish'];
  const gap = 26;

  if (!wide) {
    const before = page(sketch, 'before', { x: 60, y: 2, width: 230 }, false);
    const boxes = stack(sketch, steps, { x: 36, y: before.bottom + gap, width: 278 }, gap);
    const after = page(sketch, 'after', { x: 60, y: last(boxes).bottom + gap, width: 230 }, true);
    descend(sketch, [before, ...boxes, after]);
    repair(sketch, boxes, false);
    return sketch.scene(after.bottom + 2);
  }

  const before = page(sketch, 'before', { x: 2, y: 2, width: 170 }, false);
  // the way back runs below the first page, so the steps leave it that much room
  const boxes = stack(sketch, steps, { x: 208, y: 2, width: 320 }, gap);
  const first = boxes[0] ?? before;
  const end = last(boxes);
  descend(sketch, boxes);
  sketch.arrow(`M${before.right} ${first.centerY}`, first.left - 1, first.centerY, 'right');
  repair(sketch, boxes, true);
  // the second page ends level with the last step, however high the answers of a language are
  const height = page(column(labels), 'after', { x: 564, y: 0, width: 170 }, true).bottom;
  const after = page(
    sketch,
    'after',
    { x: 564, y: Math.max(2, end.bottom - height), width: 170 },
    true,
  );
  sketch.arrow(`M${end.right} ${end.centerY}`, after.left - 1, end.centerY, 'right');
  return sketch.scene(Math.max(after.bottom, end.bottom) + 2);
}

/** The way back from the check to the building, left of the steps; on a phone its word stands between the two. */
function repair(sketch: Sketch, boxes: readonly Placed[], wide: boolean): void {
  const build = boxes[2];
  const check = boxes[3];
  if (!build || !check) return;
  sketch.bypass(check, build, wide ? 190 : 7, 11, 'accent');
  const middle = (build.bottom + check.top) / 2;
  sketch.note('fix', wide ? 178 : 165, middle, { anchor: 'end', room: wide ? 170 : 145 });
}

/** What visitors see, what your team manages, and what carries both. */
function layers(labels: Labels, wide: boolean): Scene {
  const sketch = wide ? column(labels) : phone(labels);
  const width = wide ? COLUMN : PHONE;
  const full = width - 4;
  const gap = 26;
  const people = sketch.row(['visitors', 'team'], 14, 2, width - 28, { look: 'own', small: true });
  const band = sketch.frame(
    'system',
    2,
    last(people).bottom + gap,
    full,
    'band',
    room => last(sketch.row(['site', 'admin'], room.x, room.y, room.width)).bottom,
  );
  const api = sketch.box('api', 2, band.bottom + gap, full);
  for (const { centerX, bottom } of people) {
    sketch.arrow(`M${centerX} ${bottom}`, centerX, band.top - 1, 'down', 'accent');
    sketch.arrow(`M${centerX} ${band.bottom}`, centerX, api.top - 1, 'down');
  }

  const always = ['pages', 'media', 'mail'];
  const chosen = ['blog', 'comments', 'contact', 'newsletter', 'accounts', 'statistics'];
  const top = api.bottom + gap;
  const frames: Placed[] = [];
  if (wide) {
    const right = sketch.frame('chosen', 256, top, width - 258, 'group', room =>
      grid(sketch, chosen, room, 3),
    );
    const height = right.bottom - top;
    const left = sketch.frame(
      'always',
      2,
      top,
      242,
      'group',
      room => grid(sketch, always, room, 2),
      height,
    );
    frames.push(left, right);
  } else {
    const first = sketch.frame('always', 2, top, full, 'group', room =>
      grid(sketch, always, room, 3),
    );
    const second = sketch.frame('chosen', 2, first.bottom + 10, full, 'group', room =>
      grid(sketch, chosen, room, 2),
    );
    frames.push({ ...second, top: first.top });
  }
  const end = Math.max(...frames.map(frame => frame.bottom));
  const data = sketch.box('data', 2, end + gap, full);
  for (const { centerX } of frames) {
    sketch.arrow(`M${centerX} ${api.bottom}`, centerX, top - 1, 'down');
    sketch.arrow(`M${centerX} ${end}`, centerX, data.top - 1, 'down');
  }
  return sketch.scene(data.bottom + 2);
}

/** Frames side by side, all as high as the highest. */
function columns(
  sketch: Sketch,
  labels: Labels,
  parts: readonly { key: string; boxes: readonly string[]; look?: Look }[],
  top: number,
): readonly Placed[] {
  const each = (COLUMN - 4 - 12 * (parts.length - 1)) / parts.length;
  const draw = (target: Sketch, minimum: number): readonly Placed[] =>
    parts.map(({ key, boxes, look }, index) =>
      target.frame(
        key,
        2 + index * (each + 12),
        top,
        each,
        'group',
        room => last(stack(target, boxes, room, 8, look)).bottom,
        minimum,
      ),
    );
  const height = Math.max(...draw(column(labels), 0).map(frame => frame.bottom)) - top;
  return draw(sketch, height);
}

/** One module as an example: everything it brings, and what switching it off means. */
function module(labels: Labels, wide: boolean): Scene {
  const sketch = wide ? column(labels) : phone(labels);
  const width = wide ? COLUMN : PHONE;
  const parts = [
    { key: 'readers', boxes: ['form', 'mails', 'leave'] },
    { key: 'team', boxes: ['manage', 'rights', 'settings'] },
    { key: 'background', boxes: ['sending', 'privacy', 'erase'] },
  ];
  const headWidth = wide ? 330 : width - 4;
  const head = sketch.box('newsletter', (width - headWidth) / 2, 2, headWidth);
  let end = head.bottom;

  if (wide) {
    const frames = columns(sketch, labels, parts, head.bottom + 40);
    const half = head.bottom + 18;
    sketch.line(`M${head.centerX} ${head.bottom}V${half}`);
    sketch.line(`M${frames[0]?.centerX ?? 0} ${half}H${last(frames).centerX}`);
    for (const { centerX, top } of frames)
      sketch.arrow(`M${centerX} ${half}`, centerX, top - 1, 'down');
    end = last(frames).bottom;
  } else {
    sketch.arrow(`M${head.centerX} ${end}`, head.centerX, end + 27, 'down');
    end += 18;
    for (const { key, boxes } of parts) {
      end = sketch.frame(
        key,
        2,
        end + 10,
        width - 4,
        'group',
        room => last(stack(sketch, boxes, room, 6)).bottom,
      ).bottom;
    }
  }
  return sketch.scene(sketch.box('off', 2, end + 14, width - 4, { look: 'accent' }).bottom + 2);
}

const VERSIONS = ['first', 'second', 'third'] as const;
const STEPS = ['create', 'grow', 'update'] as const;

/** Two lines of life: the versions of the starter, and your project that starts from one of them. */
function project(labels: Labels, wide: boolean): Scene {
  return wide ? projectLanes(column(labels)) : projectColumns(phone(labels));
}

function projectLanes(sketch: Sketch): Scene {
  let versions: readonly Placed[] = [];
  let steps: readonly Placed[] = [];
  const starter = sketch.frame('starter', 2, 2, COLUMN - 4, 'band', room => {
    versions = chain(sketch, VERSIONS, room, 'starter');
    return last(versions).bottom;
  });
  const own = sketch.frame('own', 2, starter.bottom + 34, COLUMN - 4, 'own', room => {
    steps = chain(sketch, STEPS, room, 'accent');
    const keep = { x: room.x, y: last(steps).bottom + 14, width: room.width };
    return sketch.box('keep', keep.x, keep.y, keep.width, { look: 'accent' }).bottom;
  });
  const [first, , third] = versions;
  if (first && third) {
    sketch.arrow(`M${first.centerX} ${first.bottom}`, first.centerX, own.top - 1, 'down');
    sketch.arrow(
      `M${third.centerX} ${third.bottom}`,
      third.centerX,
      own.top - 1,
      'down',
      'starter',
      true,
    );
  }
  return sketch.scene(own.bottom + 2);
}

function projectColumns(sketch: Sketch): Scene {
  const width = 158;
  const right = PHONE - width - 2;
  const pair = (left: string, own: string, top: number, look: Look): readonly [Placed, Placed] => {
    const height = Math.max(sketch.heightOf(left, width), sketch.heightOf(own, width));
    return [
      sketch.box(left, 2, top, width, { height }),
      sketch.box(own, right, top, width, { height, look }),
    ];
  };
  const heads = pair('starter', 'own', 2, 'own');
  const rows = [heads];
  for (const [index, version] of VERSIONS.entries()) {
    const above = last(rows.at(-1) ?? heads);
    rows.push(pair(version, STEPS[index] ?? 'grow', above.bottom + 28, 'accent'));
  }
  descend(
    sketch,
    rows.map(([version]) => version),
  );
  descend(
    sketch,
    rows.map(([, own]) => own),
    'accent',
  );
  for (const [row, dashed] of [
    [rows[1], false],
    [rows[3], true],
  ] as const) {
    if (row) {
      const [version, own] = row;
      sketch.arrow(
        `M${version.right} ${own.centerY}`,
        own.left - 1,
        own.centerY,
        'right',
        'starter',
        dashed,
      );
    }
  }
  const top = last(rows.at(-1) ?? heads).bottom + 14;
  return sketch.scene(sketch.box('keep', 2, top, PHONE - 4, { look: 'own' }).bottom + 2);
}

/** What is there today and what is planned, on one platform. */
function outlook(labels: Labels, wide: boolean): Scene {
  const sketch = wide ? column(labels) : phone(labels);
  const width = wide ? COLUMN : PHONE;
  const today = ['site', 'admin', 'modules'];
  const later = ['shop', 'portal', 'business'];
  let frames: readonly Placed[];

  if (wide) {
    const parts = [
      { key: 'today', boxes: today },
      { key: 'planned', boxes: later, look: 'planned' as const },
    ];
    frames = columns(sketch, labels, parts, 2);
  } else {
    const now = sketch.frame(
      'today',
      2,
      2,
      width - 4,
      'group',
      room => last(stack(sketch, today, room, 6)).bottom,
    );
    const next = sketch.frame(
      'planned',
      2,
      now.bottom + 10,
      width - 4,
      'group',
      room => last(stack(sketch, later, room, 6, 'planned')).bottom,
    );
    frames = [next];
  }

  const bottom = last(frames).bottom;
  const band = sketch.frame('platform', 2, bottom + 26, width - 4, 'band', room => {
    const parts = ['signin', 'rights', 'media', 'mail', 'design'];
    if (wide) return last(sketch.row(parts, room.x, room.y, room.width, { small: true })).bottom;
    const y = grid(sketch, parts.slice(0, 4), room, 2) + 8;
    return sketch.box('design', room.x, y, room.width, { small: true }).bottom;
  });
  frames.forEach(({ centerX }, index) => {
    sketch.line(`M${centerX} ${bottom}V${band.top}`, 'starter', wide && index > 0);
  });
  return sketch.scene(band.bottom + 2);
}

const SCENES = {
  change,
  layers,
  module,
  project,
  outlook,
} satisfies Record<Exclude<DiagramName, 'flow'>, (labels: Labels, wide: boolean) => Scene>;

/** The arrangements of a diagram, from the widest to the narrowest. */
export function arrangements(name: DiagramName): readonly Arrangement[] {
  return name === 'flow' ? ['wide', 'middle', 'narrow'] : ['wide', 'narrow'];
}

export function draw(name: DiagramName, labels: Labels, arrangement: Arrangement): Scene {
  return name === 'flow'
    ? flow(labels, arrangement)
    : SCENES[name](labels, arrangement !== 'narrow');
}

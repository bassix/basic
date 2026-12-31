// The pictures that only the documentation needs: one area of the backend, the design system, the running stack.
import { Sketch } from '../libs/core/pages-default/starter-pictures/sketch.ts';

const WIDTH = 736;
const GAP = 28;

const down = (sketch, from, to, x = from.centerX, look = 'starter') =>
  sketch.arrow(`M${x} ${from.bottom}`, x, to.top - 1, 'down', look);

/** One area of the backend: its four layers, and the only door for another area. */
function backend() {
  const labels = {
    area: 'One area, for example Contact',
    presentation: ['Presentation', 'takes requests, checks permissions'],
    application: ['Application', 'use cases and published contracts'],
    domain: ['Domain', 'the rules, free of framework and database'],
    infrastructure: ['Infrastructure', 'database, e-mail, files'],
    other: ['Another area', 'sees only the published contracts'],
  };
  const sketch = new Sketch(labels, WIDTH, 17, 14);
  let application;
  const area = sketch.frame('area', 2, 2, 530, 'band', room => {
    const [side, x, width] = [150, room.x + 190, room.width - 190];
    const presentation = sketch.box('presentation', x, room.y, width);
    application = sketch.box('application', x, presentation.bottom + GAP, width);
    const domain = sketch.box('domain', x, application.bottom + GAP, width);
    const height = domain.bottom - application.top;
    const infrastructure = sketch.box('infrastructure', room.x, application.top, side, { height });
    down(sketch, presentation, application);
    down(sketch, application, domain);
    for (const { left, centerY } of [application, domain]) {
      sketch.arrow(`M${infrastructure.right} ${centerY}`, left - 1, centerY, 'right');
    }
    return domain.bottom;
  });
  const height = sketch.heightOf('other', 160);
  const other = sketch.box('other', 574, application.centerY - height / 2, 160, { look: 'accent' });
  sketch.arrow(
    `M${other.left} ${application.centerY}`,
    application.right + 1,
    application.centerY,
    'left',
    'accent',
  );
  return {
    scene: sketch.scene(area.bottom + 2),
    alt: 'One area of the backend with four layers. Presentation leads to application, application leads to domain. Infrastructure leads to application and domain. Another area reaches only the application layer, through its published contracts.',
  };
}

/** One file of design values and everything that follows from it. */
function design() {
  const labels = {
    file: ['One file', 'colours, typeface, spacing, corners'],
    build: ['The build', 'works out every shade and measures the contrast'],
    site: ['Website', 'light and dark'],
    admin: ['Admin area', 'the same components'],
    mail: ['E-mails', 'the same colours'],
    guide: ['Style guide', 'shows every part'],
  };
  const sketch = new Sketch(labels, WIDTH, 17, 14);
  const [width, x] = [370, (WIDTH - 370) / 2];
  const file = sketch.box('file', x, 2, width, { look: 'own' });
  const build = sketch.box('build', x, file.bottom + GAP, width);
  const half = build.bottom + 18;
  const row = sketch.row(['site', 'admin', 'mail', 'guide'], 2, half + GAP - 4, WIDTH - 4);
  down(sketch, file, build, file.centerX, 'accent');
  sketch.line(`M${build.centerX} ${build.bottom}V${half}`);
  sketch.line(`M${row[0].centerX} ${half}H${row[3].centerX}`);
  for (const { centerX, top } of row) sketch.arrow(`M${centerX} ${half}`, centerX, top - 1, 'down');
  return {
    scene: sketch.scene(row[0].bottom + 2),
    alt: 'One file holds the colours, the typeface, the spacing and the corners. The build works out every shade and measures the contrast. The website, the admin area, the e-mails and the style guide use the result.',
  };
}

/** The services of a running installation, from the browser to the database. */
function stack() {
  const labels = {
    browser: ['Browser', 'visitors and your team'],
    caddy: ['Caddy', 'the encrypted entrance'],
    nginx: ['nginx', 'delivers the admin area, passes on the rest'],
    node: ['Node', 'renders the website'],
    php: ['PHP', 'the API and the pictures'],
    background: 'In the background',
    worker: ['Worker', 'sends e-mails, runs planned tasks'],
    converter: ['Media worker', 'converts pictures'],
    database: ['Database', 'MariaDB, PostgreSQL or SQLite'],
  };
  const sketch = new Sketch(labels, WIDTH, 17, 14);
  const [width, x] = [440, (WIDTH - 440) / 2];
  const browser = sketch.box('browser', x, 2, width, { look: 'own' });
  const caddy = sketch.box('caddy', x, browser.bottom + GAP, width);
  const nginx = sketch.box('nginx', x, caddy.bottom + GAP, width);
  const top = nginx.bottom + GAP;
  const background = sketch.frame('background', 474, top, 260, 'group', room => {
    const worker = sketch.box('worker', room.x, room.y, room.width);
    return sketch.box('converter', room.x, worker.bottom + 8, room.width).bottom;
  });
  const height = background.bottom - top;
  const node = sketch.box('node', 2, top, 190, { height });
  const php = sketch.box('php', 240, top, 190, { height });
  const database = sketch.box('database', 240, background.bottom + GAP, 494);
  down(sketch, browser, caddy, browser.centerX, 'accent');
  down(sketch, caddy, nginx);
  down(sketch, nginx, node, 170);
  down(sketch, nginx, php, php.centerX);
  sketch.arrow(`M${node.right} ${node.centerY}`, php.left - 1, node.centerY, 'right');
  down(sketch, php, database);
  down(sketch, background, database);
  return {
    scene: sketch.scene(database.bottom + 2),
    alt: 'The browser reaches Caddy, the encrypted entrance, and then nginx. nginx delivers the admin area and passes the rest to Node, which renders the website, or to PHP, which is the API and hands out the pictures. Node asks PHP for its data. In the background one worker sends e-mails and runs planned tasks, another converts pictures. PHP and the workers use the database.',
  };
}

export function ownScenes() {
  return { backend: backend(), design: design(), stack: stack() };
}

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

// R-93-30: the carousel's bounded fade is the only WAAPI caller outside the motion boundary.
const motion = /(?:^|\/)libs\/core\/components\/motion\//;
const carousel = /(?:^|\/)libs\/core\/components\/image-carousel\/image-carousel\.ts$/;
const project = /(?:^|\/)libs\/project\//;
const libraries =
  /^(?:@angular\/animations|@lottiefiles\/[^/]+|@motionone\/[^/]+|gsap|animejs|lottie-web|lottie-player|framer-motion|motion)(?:\/|$)/;

function calleeName(callee) {
  if (callee.type === 'MemberExpression')
    return callee.computed ? callee.property.value : callee.property.name;
  return callee.type === 'Identifier' ? callee.name : undefined;
}

const text = value => typeof value === 'string' && value.trim() !== '';
const ticket = value => text(value) || (Number.isInteger(value) && value > 0);

function inside(folder, file) {
  const path = relative(folder, file);
  return path !== '' && path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

/**
 * The files of a project that may build an animation themselves until the starter can play their frames (issue 3052).
 * The list is optional. A mistake in it throws, so the check is red instead of silently forbidding or allowing a file.
 */
function motionExceptions(root) {
  const folder = resolve(root, 'libs/project');
  const list = resolve(folder, 'motion-exceptions.json');
  if (!existsSync(list)) return [];
  const refuse = problem => {
    throw new Error(`libs/project/motion-exceptions.json ${problem}`);
  };
  let entries;
  try {
    entries = JSON.parse(readFileSync(list, 'utf8'));
  } catch (error) {
    refuse(`is no valid JSON: ${error.message}`);
  }
  if (!Array.isArray(entries)) refuse('must be a list of { file, issue, reason }.');
  return entries.map((entry, index) => {
    const where = `entry ${index + 1}`;
    for (const field of ['file', 'issue', 'reason']) {
      const valid = field === 'issue' ? ticket : text;
      if (!valid(entry?.[field])) refuse(`${where} needs "${field}".`);
    }
    const file = resolve(folder, entry.file);
    if (!inside(folder, file)) refuse(`${where}: ${entry.file} lies outside libs/project.`);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile())
      refuse(`${where}: ${entry.file} does not exist as a file in libs/project.`);
    if (!inside(realpathSync(folder), realpathSync(file)))
      refuse(`${where}: ${entry.file} leads outside libs/project.`);
    return file;
  });
}

export function noMotionRule(root) {
  const exceptions = motionExceptions(root);
  return {
    meta: {
      type: 'problem',
      schema: [],
      messages: {
        boundary:
          'Continuous motion belongs in a bx-motion score. Use the keyframes kind for custom timing (R-93-30).',
      },
      // eslint.config.mjs names them in the plugin, so a changed list invalidates the results in the ESLint cache
      exceptions,
    },
    create: context =>
      motionBoundary(context, exceptions.includes(resolve(root, context.filename))),
  };
}

function motionBoundary(context, ownFrames) {
  const file = context.filename.replaceAll('\\', '/');
  const report = node => context.report({ node, messageId: 'boundary' });
  const packageImport = node => {
    if (
      project.test(file) &&
      typeof node.source?.value === 'string' &&
      libraries.test(node.source.value)
    )
      report(node);
  };
  return {
    NewExpression(node) {
      if (
        !ownFrames &&
        !motion.test(file) &&
        ['Animation', 'KeyframeEffect'].includes(calleeName(node.callee))
      )
        report(node);
    },
    CallExpression(node) {
      const callee = node.callee;
      const name = calleeName(callee);
      if (project.test(file) && ['requestAnimationFrame', 'setInterval'].includes(name))
        report(node);
      if (
        project.test(file) &&
        callee.name === 'require' &&
        libraries.test(node.arguments[0]?.value ?? '')
      )
        report(node);
    },
    MemberExpression(node) {
      const name = node.computed ? node.property.value : node.property.name;
      if (name === 'animate' && !motion.test(file) && !carousel.test(file)) report(node);
    },
    ImportDeclaration: packageImport,
    ExportNamedDeclaration: packageImport,
    ExportAllDeclaration: packageImport,
    ImportExpression: packageImport,
  };
}

export const noSmilRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { smil: 'Use bx-motion instead of SMIL or marquee (R-93-30).' },
  },
  create(context) {
    return {
      Element(node) {
        const name = node.name.toLowerCase().split(':').at(-1);
        if (
          [
            'animate',
            'animatemotion',
            'animatetransform',
            'animatecolor',
            'set',
            'discard',
            'marquee',
          ].includes(name)
        ) {
          context.report({ node, messageId: 'smil' });
        }
      },
    };
  },
};

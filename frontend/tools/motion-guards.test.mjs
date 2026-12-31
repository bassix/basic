import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, it } from 'node:test';

import angular from 'angular-eslint';
import { Linter } from 'eslint';
import stylelint from 'stylelint';

import { noMotionRule, noSmilRule } from './eslint/motion.mjs';
import { tempBase } from './temp-base.mjs';

const linter = new Linter();
const starter = noMotionRule(resolve(import.meta.dirname, '..'));
const lint = (code, filename, template = false, motion = starter) =>
  linter.verify(
    code,
    [
      {
        files: ['**/*.ts', '**/*.html'],
        languageOptions: template ? { parser: angular.templateParser } : {},
        plugins: { basic: { rules: { motion, smil: noSmilRule } } },
        rules: { [`basic/${template ? 'smil' : 'motion'}`]: 'error' },
      },
    ],
    { filename },
  );

describe('continuous motion guards', () => {
  it('refuses WAAPI outside the scene, allowing only the existing bounded carousel fade', () => {
    for (const code of [
      'part.animate([])',
      'part["animate"]([])',
      'Element.prototype.animate.call(part, [])',
      'const animate = Element.prototype.animate',
    ]) {
      assert.equal(lint(code, 'libs/core/features/example.ts').length, 1);
      assert.equal(lint(code, 'libs/core/components/motion/motion-runtime.ts').length, 0);
      assert.equal(lint(code, 'libs/core/components/image-carousel/image-carousel.ts').length, 0);
    }
  });
  it('reserves both animation constructors for motion, even in the carousel', () => {
    for (const code of [
      'new Animation()',
      'new KeyframeEffect(part, [])',
      'new window.Animation()',
      'new view["KeyframeEffect"](part, [])',
    ]) {
      for (const file of [
        'libs/project/example.ts',
        'libs/core/components/image-carousel/image-carousel.ts',
      ]) {
        const messages = lint(code, file);
        assert.equal(messages.length, 1, code);
        assert.match(messages[0].message, /bx-motion.*keyframes/);
      }
      assert.equal(lint(code, 'libs/core/components/motion/motion-runtime.ts').length, 0);
    }
    assert.equal(lint('new AnimationEvent("end")', 'libs/project/example.ts').length, 0);
  });
  it('refuses frame loops, intervals and animation packages in project code', () => {
    for (const code of [
      'requestAnimationFrame(tick)',
      'view.setInterval(tick, 1000)',
      'view["requestAnimationFrame"](tick)',
      'import x from "gsap"',
      'import("lottie-web")',
      'import { animate } from "@angular/animations"',
      'import("@lottiefiles/lottie-player")',
      'export * from "animejs"',
      'export { animate } from "motion"',
      'require("gsap/ScrollTrigger")',
      'import { animate } from "motion/react"',
    ])
      assert.equal(lint(code, 'libs/project/blocks/example.ts').length, 1, code);
    assert.equal(
      lint('import { Motion } from "@basic/components"', 'libs/project/blocks/example.ts').length,
      0,
    );
  });
  it('refuses SMIL and marquee in templates, preserving static SVG artwork', () => {
    for (const tag of ['animate', 'animateMotion', 'animateTransform', 'set', 'marquee']) {
      assert.equal(
        lint(`<svg><${tag}></${tag}></svg>`, 'libs/project/blocks/example.html', true).length,
        1,
        tag,
      );
    }
    assert.equal(lint('<svg><path bxMotionPath="route" /></svg>', 'example.html', true).length, 0);
  });
  it('refuses keyframes in component stylesheets', async () => {
    const result = await stylelint.lint({
      code: '@keyframes turn { from { opacity: 0; } to { opacity: 1; } }',
      codeFilename: 'libs/project/blocks/example/example.scss',
      configFile: '.stylelintrc.json',
    });
    assert.ok(
      result.results[0].warnings.some(warning => warning.rule === 'at-rule-disallowed-list'),
    );
  });
  it('preserves the core global state-change animations', async () => {
    const result = await stylelint.lint({
      code: '@keyframes reveal { from { opacity: 0; } to { opacity: 1; } }',
      codeFilename: 'apps/public/src/styles.scss',
      configFile: '.stylelintrc.json',
    });
    assert.equal(result.errored, false);
  });
});

describe('files of a project that may build their own animation (#3051)', () => {
  const list = 'motion-exceptions.json';
  const entry = { file: 'blocks/flight.ts', issue: '#3052', reason: 'Nested parts' };
  const roots = [];
  function project(exceptions) {
    const root = mkdtempSync(join(tempBase(), 'motion-exceptions-'));
    roots.push(root);
    mkdirSync(join(root, 'libs/project/blocks'), { recursive: true });
    mkdirSync(join(root, 'libs/core'));
    writeFileSync(join(root, 'libs/project/blocks/flight.ts'), '');
    writeFileSync(join(root, 'libs/core/example.ts'), '');
    if (exceptions !== undefined) {
      const text = typeof exceptions === 'string' ? exceptions : JSON.stringify(exceptions);
      writeFileSync(join(root, 'libs/project', list), text);
    }
    return root;
  }
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('allows the two constructors in the named file only', () => {
    const rule = noMotionRule(project([entry]));
    for (const code of ['new Animation()', 'new view.KeyframeEffect(part, [])']) {
      assert.equal(lint(code, 'libs/project/blocks/flight.ts', false, rule).length, 0, code);
      for (const file of [
        'libs/project/blocks/other.ts',
        'libs/project/flight.ts',
        'libs/core/blocks/flight.ts',
      ])
        assert.equal(lint(code, file, false, rule).length, 1, `${file}: ${code}`);
    }
  });
  it('takes the ticket as text or as a number', () => {
    const rule = noMotionRule(project([{ ...entry, issue: 3052 }]));
    assert.equal(lint('new Animation()', 'libs/project/blocks/flight.ts', false, rule).length, 0);
  });
  it('keeps everything else forbidden in the named file', () => {
    const rule = noMotionRule(project([entry]));
    for (const code of [
      'part.animate([])',
      'requestAnimationFrame(tick)',
      'view.setInterval(tick, 1000)',
      'import x from "gsap"',
      'require("gsap")',
    ])
      assert.equal(lint(code, 'libs/project/blocks/flight.ts', false, rule).length, 1, code);
  });
  it('changes nothing without the list or with an empty one', () => {
    for (const root of [project(), project([])])
      assert.equal(
        lint('new Animation()', 'libs/project/blocks/flight.ts', false, noMotionRule(root)).length,
        1,
      );
  });
  it('refuses an incomplete entry, a foreign or missing file and a JSON that is no list', () => {
    for (const [exceptions, message] of [
      [[{ ...entry, issue: undefined }], /entry 1.*"issue"/],
      [[{ ...entry, issue: ' ' }], /entry 1.*"issue"/],
      [[entry, { ...entry, reason: '' }], /entry 2.*"reason"/],
      [[{ ...entry, reason: '  ' }], /entry 1.*"reason"/],
      [[{ ...entry, reason: 1 }], /entry 1.*"reason"/],
      [[{ ...entry, file: 1 }], /entry 1.*"file"/],
      [[{ ...entry, issue: 0 }], /entry 1.*"issue"/],
      [[{ ...entry, file: undefined }], /entry 1.*"file"/],
      [[null], /entry 1.*"file"/],
      [[{ ...entry, file: '../core/example.ts' }], /outside libs\/project/],
      [[{ ...entry, file: 'blocks/../../core/example.ts' }], /outside libs\/project/],
      [[{ ...entry, file: '/etc/hosts' }], /outside libs\/project/],
      [[{ ...entry, file: '.' }], /outside libs\/project/],
      [[{ ...entry, file: 'blocks/gone.ts' }], /blocks\/gone\.ts.*does not exist/],
      [[{ ...entry, file: 'blocks' }], /blocks.*does not exist/],
      [{ file: entry.file }, /must be a list/],
      ['[{', /is no valid JSON/],
    ])
      assert.throws(
        () => noMotionRule(project(exceptions)),
        error => error.message.includes(list) && message.test(error.message),
        JSON.stringify(exceptions),
      );
  });
  it('refuses a link that leads out of the project', () => {
    const root = project([{ ...entry, file: 'blocks/link.ts' }]);
    symlinkSync(join(root, 'libs/core/example.ts'), join(root, 'libs/project/blocks/link.ts'));
    assert.throws(() => noMotionRule(root), /outside libs\/project/);
  });
});

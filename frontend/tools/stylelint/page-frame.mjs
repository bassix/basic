// Stylelint rule `basic/page-frame` (issue #398): the width and the side spacing of a page belong to `bx-page-frame`.
//
// A rule is page-level when its selector targets the component host (`:host`, `:host(...)`) or a page landmark
// (`main`, `header`, `footer`, `article`). Every selector of a list counts, and nested rules are resolved first:
// `:host { main { ... } }` is `:host main`, `:host { &.wide { ... } }` is `:host.wide`; a selector that continues with
// a descendant (`:host(.bleed) img`) targets the descendant and is not page-level.
//
// A page-level rule may not size or space its box horizontally, however it is written:
//   - `@apply` (every `@apply` of the rule, any variant prefix such as `md:`, arbitrary values, `!` and `-`): `m-*`,
//     `mx-*`, `ml-*`, `mr-*`, `ms-*`, `me-*`, `p-*`, `px-*`, `pl-*`, `pr-*`, `ps-*`, `pe-*`, `w-*` except `w-full`,
//     `size-*` except `size-full`, `max-w-*`, `min-w-*` except `min-w-0`, `container`, `inset-x-*`;
//   - declarations: `margin`, `padding` (all sides include the horizontal ones), their left,
//     right and inline longhands,
//     `width`, `max-width`, `min-width`, `inline-size`, `max-inline-size`, `min-inline-size`, except `width: 100%`
//     and `min-width: 0`.
// Anywhere in a stylesheet (any selector, class-based too) `max-w-content` is rejected, and so is `mx-auto` in the same
// rule as any `max-w-*` (all `@apply` lines of the rule combined); `mx-auto` alone stays allowed.
// The guard covers these known patterns, it does not try to catch every possible way to write a page width.
//
// Vertical spacing (`py-*`, `mt-*`, `gap-*`) and the frame utilities (`frame-*`) are fine, so is a text box that is not
// the host or a landmark (`.text { @apply max-w-reading }`).
//
// Exempt (the `overrides` of .stylelintrc.json): the frame, `admin-layout`, the style guide for now,
// and the components (`libs/core/components`, the logo): a toast, a button or the logo is a part of a page and never a
// page itself, so its size and padding are its own and not a page width or gutter.
import stylelint from 'stylelint';

const ruleName = 'basic/page-frame';
const messages = stylelint.utils.ruleMessages(ruleName, {
  utility: utility =>
    `Unexpected "${utility}" on a page-level rule: width and side spacing of a page are set by bx-page-frame only.`,
  declaration: property =>
    `Unexpected "${property}" on a page-level rule: width and side spacing of a page are set by bx-page-frame only.`,
});

const MESSAGE_CONTENT =
  'Unexpected "max-w-content": the content width is set by bx-page-frame only.';
const MESSAGE_CENTRE =
  'Unexpected "mx-auto" with a "max-w-*": do not centre a box of its own width, use the page frame.';
const name = utility => (utility.split(':').pop() ?? '').replace(/^[!-]+/, '');

const UTILITY = [
  /^m[xlrse]?-/,
  /^p[xlrse]?-/,
  /^(?:max|min)-(?:w|inline)-/,
  /^w-/,
  /^size-/,
  /^inset-x-/,
  /^container$/,
];
const ALLOWED_UTILITY = new Set(['w-full', 'size-full', 'min-w-0']);
const PROPERTY =
  /^(?:margin|padding)(?:-(?:left|right|inline(?:-start|-end)?))?$|^(?:max-|min-)?width$|^(?:max-|min-)?inline-size$/;
const ALLOWED_VALUE = {
  width: '100%',
  'min-width': '0',
  'inline-size': '100%',
  'min-inline-size': '0',
};
const LANDMARK = /^(?::host(?:\(.*\))?|:host-context\(.*\)|main|header|footer|article)(?![\w-])/;

// the part of `text` outside parentheses and brackets, split at `separators`
function split(text, separators) {
  const parts = [''];
  let depth = 0;

  for (const char of text) {
    if ('(['.includes(char)) depth += 1;
    if (')]'.includes(char)) depth -= 1;

    if (depth === 0 && separators.includes(char)) {
      parts.push('');
    } else {
      parts[parts.length - 1] += char;
    }
  }

  return parts.filter(part => part.trim() !== '');
}

// the selectors of a rule with the selectors of its parent rules substituted (`&`) or prepended
function resolve(rule) {
  const own = split(rule.selector, ',').map(selector => selector.trim());
  let parent = rule.parent;

  while (parent && parent.type !== 'rule' && parent.type !== 'root') {
    parent = parent.parent;
  }

  if (!parent || parent.type === 'root') {
    return own;
  }

  return resolve(parent).flatMap(outer =>
    own.map(selector =>
      selector.includes('&') ? selector.replaceAll('&', outer) : `${outer} ${selector}`,
    ),
  );
}

// the compound selector a rule targets: what follows the last combinator
const target = selector => {
  const compounds = split(selector.replace(/\s*([>+~])\s*/g, ' '), ' ');

  return compounds.at(-1) ?? '';
};

const pageLevel = rule => resolve(rule).some(selector => LANDMARK.test(target(selector)));
const nearestRule = node => {
  let current = node.parent;

  while (current && current.type !== 'rule') {
    current = current.parent;
  }

  return current;
};
const forbidden = utility => {
  const base = name(utility);

  return !ALLOWED_UTILITY.has(base) && UTILITY.some(pattern => pattern.test(base));
};

const rule = enabled => (root, result) => {
  if (!enabled) {
    return;
  }

  const report = (node, message) => stylelint.utils.report({ message, node, result, ruleName });

  const applied = new Map();

  root.walkAtRules('apply', atRule => {
    const owner = nearestRule(atRule);
    const utilities = atRule.params.split(/\s+/).filter(Boolean);

    if (owner) {
      applied.set(owner, [...(applied.get(owner) ?? []), ...utilities.map(name)]);
    }

    if (utilities.some(utility => name(utility) === 'max-w-content')) {
      report(atRule, MESSAGE_CONTENT);
    }

    if (!owner || !pageLevel(owner)) {
      return;
    }

    for (const utility of atRule.params.split(/\s+/).filter(Boolean)) {
      if (forbidden(utility) && name(utility) !== 'max-w-content') {
        report(atRule, messages.utility(utility));
      }
    }
  });

  for (const [owner, names] of applied) {
    if (names.includes('mx-auto') && names.some(item => item.startsWith('max-w-'))) {
      report(owner, MESSAGE_CENTRE);
    }
  }

  root.walkDecls(decl => {
    const owner = nearestRule(decl);
    const property = decl.prop.toLowerCase();

    if (!owner || decl.prop.startsWith('--') || !PROPERTY.test(property) || !pageLevel(owner)) {
      return;
    }

    if (decl.value.trim() !== ALLOWED_VALUE[property]) {
      report(decl, messages.declaration(property));
    }
  });
};

rule.ruleName = ruleName;
rule.messages = messages;

export default stylelint.createPlugin(ruleName, rule);

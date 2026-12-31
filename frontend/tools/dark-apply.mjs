// Tailwind appends :where(data-scheme) at the point where dark: occurs. Ordinary pseudo-elements
// cannot take that pseudo-class. ::part and ::slotted are deliberately excluded: they have other rules.
import scss from 'postcss-scss';
import selectorParser from 'postcss-selector-parser';

const PSEUDO_ELEMENTS =
  /^::?(before|after|first-letter|first-line)$|^::(marker|placeholder|selection|backdrop|file-selector-button)$/i;
const PSEUDO_VARIANTS = new Set([
  'before',
  'after',
  'first-letter',
  'first-line',
  'marker',
  'placeholder',
  'selection',
  'backdrop',
  'file',
]);

function targetsPseudoElement(rule) {
  // Sass's shorthand @at-root supplies its own selector; an explicit & still refers to the outer rule.
  if (
    rule.type === 'atrule' &&
    rule.name === 'at-root' &&
    rule.params &&
    !rule.params.startsWith('(')
  ) {
    return selectorTargetsPseudoElement(rule.params, rule.parent);
  }
  if (rule.type !== 'rule') return rule.parent ? targetsPseudoElement(rule.parent) : false;

  return selectorTargetsPseudoElement(rule.selector, rule.parent);
}

function selectorTargetsPseudoElement(value, parent) {
  return selectorParser()
    .astSync(value)
    .nodes.some(selector => {
      const lastCombinator = selector.nodes.findLastIndex(node => node.type === 'combinator');
      const target = selector.nodes.slice(lastCombinator + 1);

      return (
        target.some(node => node.type === 'pseudo' && PSEUDO_ELEMENTS.test(node.value)) ||
        target.some(node => node.type === 'nesting' && targetsPseudoElement(parent))
      );
    });
}

export function deadDarkUtilities(source) {
  const errors = [];

  scss.parse(source).walkAtRules('apply', rule => {
    const inheritedPseudo = targetsPseudoElement(rule.parent);

    for (const match of rule.params.matchAll(/\S+/g)) {
      const utility = match[0];
      const variants = utility.split(':').slice(0, -1);
      let pseudo = inheritedPseudo;

      for (const variant of variants) {
        if (variant === 'dark' && pseudo) {
          const prefix = source.slice(0, rule.source.start.offset);
          const parameterOffset = rule.toString().indexOf(rule.params);
          const before = rule.toString().slice(0, parameterOffset + match.index);
          const line = `${prefix}${before}`.split('\n').length;

          errors.push({ utility, line });
          break;
        }
        if (PSEUDO_VARIANTS.has(variant)) pseudo = true;
      }
    }
  });

  return errors;
}

import { join } from 'node:path';

import postcss from 'postcss';
import { compile } from 'sass';

const surface = postcss.parse(compile(join(__dirname, '_surfaces.scss')).css);
const linkSelectors: string[] = [];
surface.walkRules(rule => {
  rule.walkDecls('color', declaration => {
    if (declaration.value === 'var(--bx-link)') linkSelectors.push(rule.selector);
  });
});

it.each(['band-dark', 'band', null])(
  'limits link colour to links and the agency name on surface %s',
  band => {
    const container = document.createElement('section');
    if (band !== null) container.setAttribute('data-surface', band);
    container.innerHTML = `
      <h2 id="title">Contact</h2>
      <p id="copyright">Copyright Example</p>
      <address><p id="operator">Example Operator</p><p id="street">Example street</p></address>
      <p id="metadata">Published today</p>
      <a id="ordinary-link" href="/en/contact">Contact</a>
      <bx-developer-credit>
        <p class="credit"><a id="credit-link" href="https://agency.example.invalid/">
          <span id="credit-label">Developed by </span><span class="name" id="credit-name">Agency</span>
        </a></p>
      </bx-developer-credit>
      <bx-developer-credit><p class="credit"><span id="unlinked-label">Developed by </span>
        <span id="unlinked-name">Agency</span></p></bx-developer-credit>`;
    document.body.append(container);
    try {
      const coloured = linkSelectors.flatMap(selector =>
        Array.from(container.querySelectorAll(selector), element => element.id),
      );
      expect(coloured).toEqual(band === null ? [] : ['ordinary-link', 'credit-name']);
    } finally {
      container.remove();
    }
  },
);

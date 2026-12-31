// This entire module, including the small grammar set, belongs in a lazy chunk.
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import php from 'highlight.js/lib/languages/php';
import sql from 'highlight.js/lib/languages/sql';
import twig from 'highlight.js/lib/languages/twig';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const highlighter = hljs.newInstance();

for (const [name, grammar] of Object.entries({
  php,
  typescript,
  javascript,
  yaml,
  bash,
  json,
  xml,
  twig,
  sql,
  css,
})) {
  highlighter.registerLanguage(name, grammar);
}

const DISPLAY_NAMES: Readonly<Record<string, string>> = {
  php: 'PHP',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  yaml: 'YAML',
  bash: 'Bash',
  json: 'JSON',
  xml: 'HTML',
  twig: 'Twig',
  sql: 'SQL',
  css: 'CSS',
};
const ALIASES: Readonly<Record<string, string>> = {
  ts: 'typescript',
  js: 'javascript',
  yml: 'yaml',
  sh: 'bash',
  shell: 'bash',
  html: 'xml',
};

/** Receives an inert, already sanitized tree. Only decoded text is passed to highlight.js. */
export function highlightCode(body: HTMLElement, document: Document): string {
  for (const code of Array.from(body.querySelectorAll('pre > code'))) {
    const fence = (code.getAttribute('class') ?? '')
      .split(/\s+/)
      .find(name => name.startsWith('language-'))
      ?.slice('language-'.length)
      .toLowerCase();
    const language = fence === undefined ? undefined : (ALIASES[fence] ?? fence);
    const source = code.textContent ?? '';
    // An unknown fence remains plain text; never auto-detect a different language than the author requested.
    const known = language !== undefined && Object.hasOwn(DISPLAY_NAMES, language);

    code.textContent = source;
    if (known) {
      code.innerHTML = highlighter.highlight(source, {
        language,
        ignoreIllegals: true,
      }).value;
    } else if (language === undefined) {
      code.innerHTML = highlighter.highlightAuto(source).value;
    }
    code.classList.add('hljs');

    if (known) {
      const pre = code.parentNode;
      const parent = pre?.parentNode;
      const group = document.createElement('div');
      const caption = document.createElement('div');

      if (parent === null || parent === undefined || pre === null) continue;
      group.setAttribute('class', 'code-block');
      caption.setAttribute('class', 'code-language');
      caption.textContent = DISPLAY_NAMES[language] ?? '';
      parent.insertBefore(group, pre);
      group.appendChild(caption);
      group.appendChild(pre);
    }
  }

  return body.innerHTML;
}

import { safeEditorialSourceSet, safeEditorialUrl } from './editorial-url';
import { responsiveMediaAttribute, responsiveMediaElement } from './responsive-media';

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/** Elements that stay; everything else is removed with its content (script, style, iframe, svg, form, ...). */
const ELEMENTS = new Set(
  (
    'a abbr address article aside b blockquote br caption cite code col colgroup dd del details dfn div dl dt em ' +
    'figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img input ins kbd li mark nav ol p pre q s samp section small span strong sub summary sup table tbody td ' +
    'tfoot th thead time tr u ul var'
  ).split(' '),
);

/** Attributes that stay on every element; contact data attributes stay only on `span.bx-contact`. */
const GLOBAL_ATTRIBUTES = new Set([
  'class',
  'dir',
  'id',
  'lang',
  'title',
  ...(
    'atomic braillelabel brailleroledescription busy checked colcount colindex colindextext colspan controls current ' +
    'describedby description details disabled dropeffect errormessage expanded flowto grabbed haspopup hidden invalid ' +
    'keyshortcuts label labelledby level live modal multiline multiselectable orientation owns placeholder posinset ' +
    'pressed readonly relevant required roledescription rowcount rowindex rowindextext rowspan selected setsize sort ' +
    'valuemax valuemin valuenow valuetext'
  )
    .split(' ')
    .map(name => `aria-${name}`),
]);
const ELEMENT_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  a: ['href', 'hreflang', 'rel'],
  blockquote: ['cite'],
  col: ['span'],
  colgroup: ['span'],
  details: ['open'],
  img: ['alt', 'height', 'src', 'srcset', 'width'],
  input: ['type', 'disabled', 'checked'],
  ol: ['reversed', 'start'],
  q: ['cite'],
  span: ['data-kind', 'data-parts', 'data-whatsapp'],
  td: ['align', 'colspan', 'headers', 'rowspan'],
  th: ['align', 'colspan', 'headers', 'rowspan', 'scope'],
  time: ['datetime'],
};

function keepAttribute(
  element: Element,
  name: string,
  value: string,
  responsiveMedia: boolean,
): boolean {
  const tag = element.localName;

  if (tag === 'input') {
    return name === 'type' || name === 'disabled' || name === 'checked';
  }

  if (responsiveMedia) {
    const media = responsiveMediaAttribute(tag, name, value);
    if (media !== undefined) return media;
  }

  if (!GLOBAL_ATTRIBUTES.has(name) && !ELEMENT_ATTRIBUTES[tag]?.includes(name)) {
    return false;
  }

  switch (name) {
    case 'align':
      return value === 'left' || value === 'center' || value === 'right';
    case 'href':
    case 'src':
    case 'cite':
      return safeEditorialUrl(value);
    case 'srcset':
      return safeEditorialSourceSet(value);
    case 'id':
      return /^bx-content-[a-z0-9_-]+$/.exec(value)?.[0] === value;
    case 'class':
      if (tag === 'ul') return value === 'contains-task-list';
      if (tag === 'li') return value === 'task-list-item';
      return tag !== 'a' || value === 'bx-button' || value === 'bx-button bx-button-secondary';
    case 'data-whatsapp':
      return (
        tag === 'span' &&
        element.classList.contains('bx-contact') &&
        element.getAttribute('data-kind') === 'mobile' &&
        !element.hasAttribute('data-parts') &&
        value === 'true'
      );
    case 'data-kind':
    case 'data-parts':
      // only the contact placeholder `span.bx-contact[data-kind]` keeps it
      return (
        tag === 'span' &&
        element.classList.contains('bx-contact') &&
        (name !== 'data-parts' ||
          /^(?:[A-Za-z0-9+/]+={0,2})(?:,[A-Za-z0-9+/]+={0,2})*$/.test(value))
      );
    default:
      return true;
  }
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

function taskListCheckbox(element: Element): boolean {
  const parent = element.parentElement;
  const item = parent?.localName === 'p' ? parent.parentElement : parent;

  return (
    element.getAttribute('type')?.toLowerCase() === 'checkbox' &&
    item?.localName === 'li' &&
    item.getAttribute('class') === 'task-list-item' &&
    (item.parentElement?.localName === 'ul' || item.parentElement?.localName === 'ol')
  );
}

function clean(parent: Element, responsiveMedia: boolean): void {
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === TEXT_NODE) {
      continue;
    }

    const element = node as Element;

    // comments, processing instructions, unknown elements and anything outside the HTML namespace (svg, math) go
    if (
      node.nodeType !== ELEMENT_NODE ||
      element.namespaceURI !== HTML_NAMESPACE ||
      (!ELEMENTS.has(element.localName) &&
        !(responsiveMedia && responsiveMediaElement(element.localName))) ||
      (element.localName === 'input' && !taskListCheckbox(element))
    ) {
      node.parentNode?.removeChild(node);
      continue;
    }

    for (const { name, value } of Array.from(element.attributes)) {
      if (!keepAttribute(element, name, value, responsiveMedia)) {
        element.removeAttribute(name);
      }
    }

    if (element.localName === 'a') {
      element.setAttribute('rel', 'noopener noreferrer');
    }
    if (element.localName === 'input') {
      element.setAttribute('type', 'checkbox');
      element.setAttribute('disabled', '');
      if (element.hasAttribute('checked')) element.setAttribute('checked', '');
    }

    clean(element, responsiveMedia);
  }
}

/**
 * Defense in depth for the HTML of the API, which the backend has already sanitized (R-95-06): parses it in an inert
 * document (no script runs and no image loads while parsing) and rebuilds it from an allowlist of elements and
 * attributes. Scripts, event handlers, styles, frames, svg and `javascript:` or `data:` URLs do not survive; headings,
 * lists, tables, code, figures and the trusted `span.bx-contact` placeholders do. Contact URLs are created only after
 * cleaning by the browser decoder. Source mailto/tel links and form controls are removed, except disabled task
 * checkboxes.
 */
export function cleanRichText(html: string, document: Document, responsiveMedia = false): string {
  const inert = document.implementation.createHTMLDocument('');

  inert.body.innerHTML = html;
  clean(inert.body, responsiveMedia);

  return inert.body.innerHTML;
}

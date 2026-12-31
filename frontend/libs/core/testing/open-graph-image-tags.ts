/**
 * Read the server's metadata without processing its styles in the current page's CSP context. Chromium applies the
 * policy of the page to `style` attributes even in a template. The website allows those of its server-rendered body,
 * the admin does not, so only the head is parsed: metadata belongs there (issue 3021).
 */
export function readOpenGraphImageTags(
  element: Element,
  source: string,
): Record<string, string | null> {
  const template = element.ownerDocument.createElement('template');
  template.innerHTML = source.slice(source.indexOf('<head'), source.indexOf('</head>'));

  return Object.fromEntries(
    ['og:image', 'og:image:width', 'og:image:height', 'og:image:alt'].map(property => [
      property,
      template.content.querySelector(`meta[property="${property}"]`)?.getAttribute('content') ??
        null,
    ]),
  );
}

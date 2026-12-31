import { readOpenGraphImageTags } from './open-graph-image-tags';

it('reads SSR image metadata from inert template content', () => {
  const createElement = jest.spyOn(document, 'createElement');
  try {
    expect(
      readOpenGraphImageTags(
        document.documentElement,
        `<!doctype html><html><head>
        <style nonce="other-request">body { color: red }</style>
        <meta property="og:image" content="https://example.test/image.webp">
        <meta property="og:image:width" content="1600">
        <meta property="og:image:alt" content="Lake &amp; forest">
      </head><body><i style="color: red"></i><meta property="og:image:height" content="900"></body></html>`,
      ),
    ).toEqual({
      'og:image': 'https://example.test/image.webp',
      'og:image:width': '1600',
      'og:image:height': null,
      'og:image:alt': 'Lake & forest',
    });

    expect(createElement).toHaveBeenCalledWith('template');
    const template = createElement.mock.results[0]?.value as HTMLTemplateElement;
    const style = template.content.querySelector('style');
    expect(template.isConnected).toBe(false);
    expect(style?.ownerDocument).not.toBe(document);
    expect(style?.sheet).toBeNull();
    expect(template.content.querySelector('[style]')).toBeNull();
  } finally {
    createElement.mockRestore();
  }
});

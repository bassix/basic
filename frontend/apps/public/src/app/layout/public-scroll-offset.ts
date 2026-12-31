/** Fragment scrolling clears the public banner, including a project's replacement, and an optional sticky bar. */
export function publicScrollOffset(document: Document): [number, number] {
  const banner = document.querySelector('bx-public-shell header, bx-public-shell [role="banner"]');
  const bar = document.querySelector('[data-sticky-offset]');

  return [
    0,
    (banner?.getBoundingClientRect().height ?? 0) + (bar?.getBoundingClientRect().height ?? 0),
  ];
}

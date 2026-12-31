// Critical CSS extraction filters @property rules in the linked sheet. A separate inline head style is not filtered:
// every component has its registered initial values even while the global stylesheet still has media="print".
import globalProperties from './postcss-global-properties.cjs';

const { optimized } = await globalProperties.registrations();
export const globalPropertyStyle = `<style id="bx-global-properties" nonce="__CSP_NONCE__">${[...optimized.values()].join('')}</style>`;

/** Used for both generated entry documents before Angular builds the CSR and SSR variants. */
export function inlineGlobalProperties(html) {
  if (!/<head\b[^>]*>/i.test(html))
    throw new Error('Cannot inline Tailwind registrations without a document head');
  // Keep the encoding declaration within HTML's first 1024 bytes even with the complete registry in front of CSS.
  const charset = /<meta\s+charset\s*=\s*["']utf-8["']\s*\/?>/i.exec(html)?.[0] ?? '';
  return html
    .replace(charset, '')
    .replace(/<head\b[^>]*>/i, head => `${head}${charset}\n    ${globalPropertyStyle}`);
}

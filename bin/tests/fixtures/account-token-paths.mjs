import { registerHooks } from 'node:module';

const localesUrl = new URL('../../../frontend/libs/core/i18n/src/locales.ts', import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './locales' && context.parentURL?.endsWith('/legal-slugs.ts')) {
      return nextResolve(localesUrl.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { LEGACY_ACCOUNT_ROOTS, pageSegments } = await import('../../../frontend/libs/core/i18n/src/legal-slugs.ts');
const { SUPPORTED_LOCALES } = await import(localesUrl.href);

for (const locale of SUPPORTED_LOCALES) {
  for (const task of ['confirm', 'reset', 'confirm-email', 'invite']) {
    const [root, slug] = pageSegments('account/' + task, locale);
    for (const segment of [root, LEGACY_ACCOUNT_ROOTS[locale]]) {
      console.log('/' + locale + '/' + segment + '/' + slug);
    }
  }
}

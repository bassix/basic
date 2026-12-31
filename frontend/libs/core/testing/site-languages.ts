import { DEFAULT_LOCALE, defineLocales, SUPPORTED_LOCALES } from '@basic/i18n';

/** Runs a check on a site that begins with German and offers English, then restores the languages of the starter. */
export async function onGermanSite(check: () => Promise<void> | void): Promise<void> {
  const locales = [...SUPPORTED_LOCALES];
  const defaultLocale = DEFAULT_LOCALE;

  defineLocales({ locales: ['de', 'en'], defaultLocale: 'de' });
  try {
    await check();
  } finally {
    defineLocales({ locales, defaultLocale });
  }
}

/** The language tabs of an editor and the one it opened. */
export function languageTabs(root: ParentNode): { names: string[]; open: string | undefined } {
  const tabs = [...root.querySelectorAll('[role="tab"]')];
  const name = (tab: Element | undefined): string | undefined => tab?.textContent?.trim();

  return {
    names: tabs.map(tab => name(tab) ?? ''),
    open: name(tabs.find(tab => tab.getAttribute('aria-selected') === 'true')),
  };
}

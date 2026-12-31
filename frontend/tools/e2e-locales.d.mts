export const STARTER_LOCALES: readonly string[];
export function enabledLocales(root: string): {
  locales: string[];
  first: string;
  defaultLocale: string;
};

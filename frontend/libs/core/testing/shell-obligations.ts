import { type Locale, pageSegments } from '@basic/i18n';

export interface ShellObligations {
  readonly locale: Locale;
  readonly locales: readonly Locale[];
  readonly cookieSettings: string | null;
}

/** Closed overlays cannot satisfy a shell obligation until their trigger opens them. */
export function availableShellElements(root: HTMLElement, selector: string): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
    element =>
      element.closest('[hidden], [inert], [aria-hidden="true"], dialog:not([open])') === null,
  );
}

/** Checks rendered output, so a project can compose its own markup as well as the starter building blocks. */
export function shellProblems(root: HTMLElement, options: ShellObligations): string[] {
  const problems: string[] = [];
  const available = (selector: string): HTMLElement[] => availableShellElements(root, selector);
  const landmarks = (tag: string, role: string): Element[] =>
    available(`${tag}, [role="${role}"]`).filter(
      element =>
        element.getAttribute('role') === role ||
        (element.getAttribute('role') === null &&
          element.parentElement?.closest('article, aside, main, nav, section, header, footer') ===
            null),
    );

  if (landmarks('header', 'banner').length !== 1) problems.push('banner');
  if (landmarks('footer', 'contentinfo').length !== 1) problems.push('contentinfo');
  if (available('main#main[tabindex="-1"]').length !== 1) problems.push('skip-target');

  const links = available('a[href]').filter(element => element.textContent?.trim());

  for (const page of ['legal-notice', 'privacy'] as const) {
    const href = ['', options.locale, ...pageSegments(page, options.locale)].join('/');

    if (!links.some(link => link.getAttribute('href') === href)) problems.push(page);
  }
  if (
    options.cookieSettings !== null &&
    !available('button:not(:disabled), a[href]').some(
      control => control.textContent?.trim() === options.cookieSettings,
    )
  ) {
    problems.push('cookie-settings');
  }
  if (
    options.locales.length > 1 &&
    !options.locales.every(locale =>
      links.some(link => {
        const href = link.getAttribute('href') ?? '';

        return (
          link.getAttribute('hreflang') === locale &&
          (href === `/${locale}` || href.startsWith(`/${locale}/`))
        );
      }),
    )
  ) {
    problems.push('languages');
  }

  return problems;
}

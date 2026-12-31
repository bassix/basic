import { ALL_THEMES, THEMES } from '../components/theme-toggle/theme';

/**
 * True while design/tokens.json declares all four starter themes. A build-out that keeps only its own brand (issue
 * 1099) has fewer; the specs that name Indigo, Terracotta or Sunset, or count four themes, are skipped there instead of
 * failing: they test the starter's themes, which the build-out no longer has. The single-theme behaviour has its own
 * spec (`single-theme.spec.ts`).
 */
export const HAS_STARTER_THEMES = THEMES.length === ALL_THEMES.length;

/** `it` for a test that needs the four starter themes; where it is skipped the test name says why. */
const skipped = (name: string, ...rest: unknown[]): void =>
  (it.skip as (...args: unknown[]) => void)(`[starter-only: needs four themes] ${name}`, ...rest);
// `.each`, `.only` and `.failing` would bypass the skip; they skip too, with the same prefix.
const skipEach =
  () =>
  (name: string, ...rest: unknown[]): void =>
    skipped(name, ...rest);

export const itStarter: jest.It = HAS_STARTER_THEMES
  ? it
  : (Object.assign(skipped, {
      each: skipEach,
      only: skipped,
      failing: skipped,
      skip: skipped,
    }) as unknown as jest.It);

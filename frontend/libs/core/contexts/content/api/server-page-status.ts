import { type Locale } from '@basic/i18n';

const PUBLIC_READ_TIMEOUT = 4000;

/** Anonymous fixed-path lookup; only a definite missing page suppresses the language redirect. */
export async function serverBlogMissing(
  base: string | undefined,
  locale: Locale,
): Promise<boolean> {
  if (!base) return false;
  try {
    const response = await fetch(`${base.replace(/\/+$/, '')}/api/pages/${locale}/blog`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(PUBLIC_READ_TIMEOUT),
    });
    return response.status === 404 || response.status === 410;
  } catch {
    return false;
  }
}

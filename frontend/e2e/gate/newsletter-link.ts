/** Extract only the delivered confirmation URL. Never include mail content or tokens in diagnostics. */
export function newsletterConfirmationLink(
  plaintext: string,
  html: string,
  expectedOrigin: string,
): string {
  try {
    // The two alternatives normally contain the same URL; duplicates across parts are one link.
    const decoded = html.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, entity => {
      const named: Record<string, string> = {
        '&amp;': '&',
        '&quot;': '"',
        '&apos;': "'",
        '&lt;': '<',
        '&gt;': '>',
      };
      return (
        named[entity.toLowerCase()] ??
        String.fromCodePoint(
          entity[2]?.toLowerCase() === 'x'
            ? Number.parseInt(entity.slice(3, -1), 16)
            : Number.parseInt(entity.slice(2, -1), 10),
        )
      );
    });
    const links = new Set(
      `${plaintext}\n${decoded}`
        .match(/https?:\/\/[^\s<>"']+/g)
        ?.filter(link => link.includes('/newsletter/confirm')) ?? [],
    );
    if (links.size !== 1) throw new Error();
    const link = [...links][0] ?? '';
    const url = new URL(link);
    if (
      url.origin !== new URL(expectedOrigin).origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^\/en\/newsletter\/confirm\/[A-Za-z0-9_-]{22}$/.test(url.pathname) ||
      url.href !== link
    )
      throw new Error();
    return link;
  } catch {
    throw new Error('Gate confirmation mail must contain one expected confirmation link');
  }
}

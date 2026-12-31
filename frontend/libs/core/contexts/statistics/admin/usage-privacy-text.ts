/** The legal Markdown renderer runs on the server; this dialog uses escaped plain text without loading a parser. */
export function usagePrivacyText(markdown: string): string {
  return markdown
    .split('\n')
    .map(line =>
      line
        .trim()
        .replace(/^#{1,6}\s+/, '')
        .replaceAll('`', '')
        .replace(/^\|\s*|\s*\|$/g, '')
        .replace(/\s*\|\s*/g, ': '),
    )
    .join('\n')
    .trim();
}

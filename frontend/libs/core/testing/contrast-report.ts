import type { RolePairing } from '../pages-default/styleguide/styleguide-data';

// Rows of one markdown table of the report: the "<Theme> <scheme>" section of the Basic theme, then the table under
// its sub heading ("Pairings" or "Roles"), which ends at the next heading.
export function tableRows(report: string, scheme: string, heading: string): string[][] {
  const section =
    report
      .split(`### Basic ${scheme}\n`)[1]
      ?.split('\n### ')[0]
      ?.split(`#### ${heading}\n`)[1]
      ?.split('\n#### ')[0] ?? '';

  return section
    .split('\n')
    .filter(line => line.startsWith('| ') && !line.startsWith('| ---') && !line.startsWith('|---'))
    .slice(1)
    .map(line =>
      line
        .split('|')
        .slice(1, -1)
        .map(cell => cell.trim().replaceAll('`', '')),
    );
}

export function pairingRows(
  report: string,
  pairings: RolePairing[],
  scheme: string,
): { actual: string[][]; expected: string[][] } {
  // Ground ratios are informational. Only required pairings reach the style guide.
  const expected = tableRows(report, scheme, 'Pairings').filter(
    row => row[5] !== 'information (ground)',
  );
  const actual = pairings
    .filter(pair => pair.scheme === scheme)
    .map(pair => [
      pair.foreground,
      pair.background,
      pair.kind,
      `${pair.minRatio}:1`,
      pair.ratio,
      pair.exempt ? 'exempt (brand)' : 'pass',
    ]);

  return { actual, expected };
}

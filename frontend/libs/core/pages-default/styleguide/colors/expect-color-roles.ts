import type { Preset } from '../styleguide-data';

export function expectColorRoles(root: HTMLElement, preset: Preset): void {
  const rows = Array.from(root.querySelectorAll('#basics-color-roles tbody tr')).filter(
    row => row.querySelector('th[scope="row"]') !== null,
  );

  expect(rows).toHaveLength(Object.keys(preset.schemes.light).length);

  for (const pair of preset.pairings) {
    const column = pair.scheme === 'light' ? 1 : 3;
    // the logo colours (`brand-orange`, `brand-blue`, R-21-54) are no roles: the pair shows at its background only
    const roles = pair.foreground.startsWith('brand-')
      ? [pair.background]
      : [pair.foreground, pair.background];

    for (const role of roles) {
      const row = rows.find(item =>
        Array.from(item.querySelectorAll('th[scope="row"] code')).some(
          code => code.textContent === role,
        ),
      );
      const text = row?.querySelectorAll('td')[column]?.textContent ?? '';

      expect(text).toContain(pair.ratio);
    }
  }
}

import { contrastRatio } from '@basic/basics';
import type { SchemeName } from '@basic/basics';

import colors from '../../../../../../design/examples/categorical.json';
import { categoricalRoles } from '../../../basics/categorical.ts';

/** The token pipeline selects each on-colour; values are scoped to this example, never the document. */
export function examplePalette(
  scheme: SchemeName,
): readonly { name: string; background: string; foreground: string; ratio: number }[] {
  const roles = categoricalRoles(colors, scheme);
  return colors.map((color, index) => {
    const background = roles['cat-' + (index + 1)]?.hex ?? '';
    const foreground = roles['on-cat-' + (index + 1)]?.hex ?? '';
    return {
      name: color.name,
      background,
      foreground,
      ratio: contrastRatio(background, foreground),
    };
  });
}

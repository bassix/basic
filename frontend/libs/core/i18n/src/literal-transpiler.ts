import { Injectable } from '@angular/core';
import { DefaultTranspiler, type TranspileParams, getValue } from '@jsverse/transloco';

/**
 * Parameters are inserted as text, never read as placeholders (issue 1795). Transloco's default transpiler searches
 * the whole text again after every substitution, so a parameter holding the placeholder syntax was interpreted: a
 * campaign subject `Hi {{name}}` passed as `name` replaced itself forever and froze the tab, `{{ other.key }}` became
 * another text and `{{name|fallback}}` vanished. Here the catalogue text is read once; a placeholder that is no
 * parameter still resolves to another catalogue text, exactly as before.
 */
@Injectable()
export class LiteralParamsTranspiler extends DefaultTranspiler {
  public override transpile(input: TranspileParams): unknown {
    const { value, params = {}, translation, key } = input;
    if (typeof value !== 'string') return super.transpile(input);
    return value.replace(this.interpolationMatcher, (_match: string, name: string): string => {
      const path = name.trim();
      const param: unknown = getValue(params, path);
      if (param !== undefined && param !== null) return text(param);
      const reference: unknown = translation[path];
      return reference !== undefined && reference !== null
        ? text(this.transpile({ value: reference, params, translation, key }))
        : '';
    });
  }
}

/** A text, number or flag as text; anything else (an object) inserts nothing. */
function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : '';
}

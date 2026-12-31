import ts from 'typescript';

/** The value of `export const <name>` without `as const` or `satisfies`, or null when site.ts has no such one. */
function initializer(source, name) {
  for (const statement of ts.createSourceFile('site.ts', source, ts.ScriptTarget.Latest)
    .statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name) continue;
      let value = declaration.initializer;
      while (value && (ts.isAsExpression(value) || ts.isSatisfiesExpression(value)))
        value = value.expression;
      return value ?? null;
    }
  }
  return null;
}

/**
 * Reads the name of the site and the switch of the starter's start page from the source of libs/project/site.ts. The
 * file itself may hold components in a slot of the header, and Playwright cannot load Angular (issue 3037).
 */
export function siteValues(source) {
  const name = initializer(source, 'SITE_NAME');
  if (!name || !ts.isStringLiteralLike(name))
    throw new Error("site.ts must give SITE_NAME as a plain text: export const SITE_NAME = '…';");
  const presentation = initializer(source, 'STARTER_PRESENTATION');
  const { TrueKeyword, FalseKeyword } = ts.SyntaxKind;
  if (presentation && ![TrueKeyword, FalseKeyword].includes(presentation.kind))
    throw new Error('site.ts must give STARTER_PRESENTATION as true or false');
  return { name: name.text, presentation: presentation?.kind === TrueKeyword };
}

// Angular's production optimizer can rewrite double quotes as backticks (issue 2999).
// Match the component definition, so a reference to its tag cannot block another chunk.
export function definesPage(source: string, selector: string): boolean {
  const definitions = source.matchAll(/\bselectors\s*:\s*\[\s*\[\s*(["'`])([\w-]+)\1\s*\]/g);
  return Array.from(definitions).some(match => match[2] === selector);
}

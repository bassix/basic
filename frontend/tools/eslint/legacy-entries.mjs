import { existsSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';

/** A build-out may remove examples in its own paths without editing a starter-owned exception list. */
export function legacyEntryApplies(root, file, buildOutPaths) {
  if (existsSync(join(root, file))) return true;
  if (!existsSync(join(root, '.starter.lock'))) return true;
  return !buildOutPaths.some(pattern => matchesGlob(file, pattern));
}

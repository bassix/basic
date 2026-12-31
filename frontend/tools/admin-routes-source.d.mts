export interface NavEntry {
  title: string;
  permission: string | undefined;
  order: number;
  section: string | undefined;
}

export function declaredSegments(source: string): string[];
export function framePaths(source: string): string[];
export function navEntries(source: string): NavEntry[];
export function navSections(pageSource: string): Record<string, { title: string; order: number }>;
export function permissionProfiles(markdown: string): Map<string, Set<string>>;
export function expectedNavigation(options: {
  entries: NavEntry[];
  sections: Record<string, { title: string; order: number }>;
  holders: Map<string, Set<string>>;
  profile: string;
  label: (key: string) => string;
}): string[];

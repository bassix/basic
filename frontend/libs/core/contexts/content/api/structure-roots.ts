import { type Locale } from '@basic/i18n';

export interface StructureRoot {
  readonly key: string;
  readonly labels: Readonly<Partial<Record<Locale, string>>>;
  readonly purpose: 'taxonomy' | 'navigation';
  readonly sortOrder: number;
  readonly reserved: boolean;
}
export interface StructureRootCatalog {
  readonly revision: number;
  readonly items: readonly StructureRoot[];
}
export interface NavigationRootRemoval {
  readonly key: string;
  readonly mode: 'clear' | 'delete';
  readonly revision: number;
  readonly treeRevision: number;
  readonly usageRevision: string;
  readonly entryCount: number;
  readonly bound: boolean;
  readonly initialized: boolean;
}

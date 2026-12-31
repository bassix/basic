import type { SitePublic } from '@basic/api';
import { type Locale, type Topic } from '@basic/i18n';

import type { DiagramName } from '../starter-pictures/scenes';
import type { Labels } from '../starter-pictures/sketch';

/** The diagram each topic shows; its texts stand in the section it belongs to. */
export const TOPIC_DIAGRAMS: Record<Topic, DiagramName> = {
  factory: 'change',
  foundation: 'layers',
  modules: 'module',
  project: 'project',
  outlook: 'outlook',
};

interface Article {
  readonly title: string;
  readonly description: string;
  readonly sections: readonly {
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly items?: readonly string[];
    readonly planned?: boolean;
    readonly moduleList?: boolean;
    readonly picture?: {
      readonly alt: string;
      readonly caption: string;
      readonly labels: Labels;
    };
  }[];
}

export interface Reading {
  readonly id: Topic;
  readonly articles: Record<Topic, Article>;
  readonly home: SitePublic['home'];
}

export function eligible(site: SitePublic): boolean {
  return site.home?.starter ?? Object.keys(site.home?.paths ?? {}).length === 0;
}

const loaders = {
  en: () => import('#starter-topics/en'),
  de: () => import('#starter-topics/de'),
  pl: () => import('#starter-topics/pl'),
  fr: () => import('#starter-topics/fr'),
  es: () => import('#starter-topics/es'),
  nl: () => import('#starter-topics/nl'),
  it: () => import('#starter-topics/it'),
} satisfies Record<Locale, () => Promise<unknown>>;

export async function reading(
  id: Topic,
  locale: Locale,
  home?: SitePublic['home'],
): Promise<Reading> {
  const { default: content } = await loaders[locale]();
  const articles = content as Record<Topic, Article>;
  if (!articles[id]) throw new Error('Missing starter topics');
  return { id, articles, home };
}

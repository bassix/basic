import type { Locale } from './locales';

export const TOPIC_SLUGS = {
  factory: {
    en: 'about/ai-software-factory',
    de: 'ueber/ki-softwarefabrik',
    pl: 'o-projekcie/fabryka-oprogramowania-ai',
    fr: 'a-propos/fabrique-logicielle-ia',
    es: 'acerca-de/fabrica-de-software-ia',
    nl: 'over/ai-softwarefabriek',
    it: 'informazioni/fabbrica-software-ia',
  },
  foundation: {
    en: 'about/website-foundation',
    de: 'ueber/website-grundlage',
    pl: 'o-projekcie/podstawa-strony',
    fr: 'a-propos/fondations-du-site',
    es: 'acerca-de/base-del-sitio',
    nl: 'over/websitebasis',
    it: 'informazioni/base-del-sito',
  },
  modules: {
    en: 'about/modules',
    de: 'ueber/module',
    pl: 'o-projekcie/moduly',
    fr: 'a-propos/modules',
    es: 'acerca-de/modulos',
    nl: 'over/modules',
    it: 'informazioni/moduli',
  },
  project: {
    en: 'about/your-own-project',
    de: 'ueber/eigenes-projekt',
    pl: 'o-projekcie/wlasny-projekt',
    fr: 'a-propos/votre-projet',
    es: 'acerca-de/tu-proyecto',
    nl: 'over/eigen-project',
    it: 'informazioni/il-tuo-progetto',
  },
  outlook: {
    en: 'about/outlook',
    de: 'ueber/ausblick',
    pl: 'o-projekcie/perspektywy',
    fr: 'a-propos/perspectives',
    es: 'acerca-de/perspectivas',
    nl: 'over/vooruitblik',
    it: 'informazioni/prospettive',
  },
} as const;

export type Topic = keyof typeof TOPIC_SLUGS;
export const TOPICS = Object.keys(TOPIC_SLUGS) as Topic[];

export function topicUrl(topic: Topic, locale: Locale): string {
  return `/${locale}/${TOPIC_SLUGS[topic][locale]}`;
}

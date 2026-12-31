import { type BlogAtomFeed } from '@basic/contexts/blog/api';

export interface AtomTexts {
  readonly title: string;
  readonly description: string;
  readonly publisher: string;
}

/** XML 1.0 text/attributes, including control characters that escaping alone cannot make legal. */
function xml(value: string): string {
  return Array.from(value)
    .filter(character => {
      const code = character.codePointAt(0) ?? 0;

      return (
        code === 9 ||
        code === 10 ||
        code === 13 ||
        (code >= 0x20 && code <= 0xd7ff) ||
        (code >= 0xe000 && code <= 0xfffd) ||
        code >= 0x10000
      );
    })
    .join('')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Plain-text summaries; every element is explicit and no backend object is serialized wholesale. */
export function blogAtom(feed: BlogAtomFeed, texts: AtomTexts): string {
  const self = new URL(feed.href);
  const category = feed.category ?? null;
  const alternate = category?.href ?? `/${feed.locale}/blog`;
  const id =
    category === null
      ? feed.href
      : `${self.origin}/#blog-category-feed-${category.id}-${feed.locale}`;
  const title = category === null ? texts.title : `${texts.title}: ${category.name}`;
  const entries = feed.items.map(item => {
    // A revision written before a scheduled publication cannot predate its first public appearance.
    const updated =
      Date.parse(item.updatedAt) < Date.parse(item.publishedAt) ? item.publishedAt : item.updatedAt;

    return `<entry>
<id>${xml(item.id)}</id>
<title type="text">${xml(item.title)}</title>
<link rel="alternate" href="${xml(item.url)}"/>
<published>${xml(item.publishedAt)}</published>
<updated>${xml(updated)}</updated>
<summary type="text">${xml(item.summary)}</summary>
</entry>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${xml(feed.locale)}">
<id>${xml(id)}</id>
<title type="text">${xml(title)}</title>
<subtitle type="text">${xml(texts.description)}</subtitle>
<updated>${xml(feed.updatedAt)}</updated>
<author><name>${xml(texts.publisher || texts.title)}</name></author>
<link rel="self" type="application/atom+xml" href="${xml(feed.href)}"/>
<link rel="alternate" href="${xml(new URL(alternate, self).href)}"/>
${entries.join('\n')}
</feed>\n`;
}

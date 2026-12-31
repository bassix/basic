---
{"title":"De openbare API lezen met curl en TypeScript","slug":"voorbeeld-openbare-api","excerpt":"Haal gepubliceerde berichten via hetzelfde openbare eindpunt op met curl of TypeScript.","imageAlt":"De openbare API lezen met curl en TypeScript"}
---

Haal gepubliceerde berichten via hetzelfde openbare eindpunt op met curl of TypeScript. Het shellcommando gebruikt een native lokale frontend; geef die oorsprong als URL door aan loadPosts. Controleer de HTTP-status voordat u JSON leest. Het onderstaande antwoord toont een lege verzameling als voorbeeld, zonder dat resultaat te garanderen.

```bash
#!/bin/sh
set -eu
curl --fail-with-body --silent --show-error \
  --header 'Accept: application/ld+json' \
  'http://localhost:10242/api/blog/posts?locale=en&page=1'
```

```typescript
interface Post {
  readonly id: string;
  readonly title: string;
  readonly slug: string;
}

interface Page {
  readonly items: readonly Post[];
  readonly total: number;
}

export async function loadPosts(baseUrl: URL): Promise<Page> {
  const url = new URL('/api/blog/posts?locale=en&page=1', baseUrl);
  const response = await fetch(url, { headers: { Accept: 'application/ld+json' } });
  if (!response.ok) throw new Error('Request failed: ' + response.status);
  return (await response.json()) as Page;
}
```

```json
{"items":[],"total":0,"page":1,"pages":0}
```

[Voorbeeld downloaden (.tar.gz)]({{document:api-example}})

Schrijf ons via ons [contactformulier](/nl/contact).

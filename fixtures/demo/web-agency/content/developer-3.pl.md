---
{"title":"Odczyt publicznego API przez curl i TypeScript","slug":"przyklad-publicznego-api","excerpt":"Opublikowane wpisy można pobrać z tego samego publicznego punktu końcowego za pomocą curl lub TypeScript.","imageAlt":"Odczyt publicznego API przez curl i TypeScript"}
---

Opublikowane wpisy można pobrać z tego samego publicznego punktu końcowego za pomocą curl lub TypeScript. Polecenie powłoki korzysta z lokalnego interfejsu natywnego; jego źródło należy przekazać jako URL do loadPosts. Przed odczytem JSON należy sprawdzić status HTTP. Poniższa odpowiedź przedstawia pustą kolekcję jako przykład, bez gwarancji takiego wyniku.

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

[Pobranie przykładu (.tar.gz)]({{document:api-example}})

Prosimy skorzystać z naszego [formularza kontaktowego](/pl/kontakt).

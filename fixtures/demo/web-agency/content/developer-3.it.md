---
{"title":"Leggere l’API pubblica con curl e TypeScript","slug":"esempio-api-pubblica","excerpt":"Recuperi gli articoli pubblicati dallo stesso endpoint pubblico con curl o TypeScript.","imageAlt":"Leggere l’API pubblica con curl e TypeScript"}
---

Recuperi gli articoli pubblicati dallo stesso endpoint pubblico con curl o TypeScript. Il comando shell utilizza un’interfaccia locale nativa; passi tale origine come URL a loadPosts. Verifichi lo stato HTTP prima di leggere il JSON. La risposta sottostante illustra una raccolta vuota, senza garantire tale risultato.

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

[Scaricare l’esempio (.tar.gz)]({{document:api-example}})

Ci scriva tramite il nostro [modulo di contatto](/it/contatti).

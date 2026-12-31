---
{"title":"Die öffentliche API mit curl und TypeScript lesen","slug":"oeffentliche-api-beispiel","excerpt":"Rufen Sie veröffentlichte Beiträge mit curl oder TypeScript über denselben öffentlichen Endpunkt ab.","imageAlt":"Die öffentliche API mit curl und TypeScript lesen"}
---

Rufen Sie veröffentlichte Beiträge mit curl oder TypeScript über denselben öffentlichen Endpunkt ab. Der Shell-Befehl nutzt ein natives lokales Frontend; übergeben Sie diesen Ursprung als URL an loadPosts. Prüfen Sie den HTTP-Status vor dem Lesen von JSON. Die Antwort unten zeigt beispielhaft eine leere Sammlung, kein garantiertes Ergebnis.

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

[Beispiel herunterladen (.tar.gz)]({{document:api-example}})

Schreiben Sie uns über unser [Kontaktformular](/de/kontakt).

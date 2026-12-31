---
{"title":"Lire l’API publique avec curl et TypeScript","slug":"exemple-api-publique","excerpt":"Récupérez les articles publiés via le même point d’accès public avec curl ou TypeScript.","imageAlt":"Lire l’API publique avec curl et TypeScript"}
---

Récupérez les articles publiés via le même point d’accès public avec curl ou TypeScript. La commande shell utilise une interface locale native ; passez cette origine à loadPosts sous forme d’URL. Vérifiez le statut HTTP avant de lire le JSON. La réponse ci-dessous illustre une collection vide, sans garantir ce résultat.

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

[Télécharger l’exemple (.tar.gz)]({{document:api-example}})

Contactez-nous via notre [formulaire de contact](/fr/contact).

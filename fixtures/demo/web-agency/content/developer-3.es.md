---
{"title":"Leer la API pública con curl y TypeScript","slug":"ejemplo-api-publica","excerpt":"Recupere artículos publicados desde el mismo punto de acceso público con curl o TypeScript.","imageAlt":"Leer la API pública con curl y TypeScript"}
---

Recupere artículos publicados desde el mismo punto de acceso público con curl o TypeScript. El comando de shell utiliza una interfaz local nativa; pase ese origen como URL a loadPosts. Compruebe el estado HTTP antes de leer el JSON. La respuesta inferior ilustra una colección vacía, sin garantizar ese resultado.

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

[Descargar el ejemplo (.tar.gz)]({{document:api-example}})

Escríbanos a través de nuestro [formulario de contacto](/es/contacto).

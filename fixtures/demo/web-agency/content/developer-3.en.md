---
{"title":"Read the public API with curl and TypeScript","slug":"public-api-example","excerpt":"Retrieve published posts from the same public endpoint with curl or TypeScript.","imageAlt":"Read the public API with curl and TypeScript"}
---

Retrieve published posts from the same public endpoint with curl or TypeScript. The shell command targets a native local frontend; pass that origin to loadPosts as a URL. Check the HTTP status before reading JSON. The response below is an empty collection example, not a guaranteed result.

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

[Download example (.tar.gz)]({{document:api-example}})

Write to us through our [contact form](/en/contact).

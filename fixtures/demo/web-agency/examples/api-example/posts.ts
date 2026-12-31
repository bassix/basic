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

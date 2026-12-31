import { type APIResponse } from '@playwright/test';

const creates = [
  { path: '/api/admin/blog/posts', status: 201, kind: 'post' },
  { path: '/api/admin/media', status: 202, kind: 'image' },
  { path: '/api/admin/media-folders', status: 201, kind: 'folder' },
] as const;

type Kind = (typeof creates)[number]['kind'];
export interface ImageRevision {
  id: string;
  version: number;
  releaseRevision: number;
  trashed?: boolean;
  folderId?: string | null;
}

type Revision = Pick<ImageRevision, 'id' | 'version'>;

interface Mutation {
  version?: number;
  items?: Revision[];
  releaseMedia?: Revision[];
}

type Removers = Record<Kind, (id: string) => Promise<void>>;

/** Only successful creates at configured origins convey ownership. A duplicate
 * upload refusal can also include an id, but it belongs to somebody else. */
export class CreationJournal {
  private readonly ids = {
    post: new Set<string>(),
    image: new Set<string>(),
    folder: new Set<string>(),
  };
  private readonly versions = new Map<string, number>();
  private readonly folderVersions = new Map<string, number>();
  private readonly images = new Map<string, ImageRevision>();
  private readonly pending = new Set<Promise<unknown>>();
  public keepForNextPhase = false;

  constructor(
    private readonly origin: string,
    private readonly pickerOrigin?: string,
  ) {}

  public matches(url: URL): boolean {
    return (
      (url.origin === this.origin &&
        (creates.some(create => create.path === url.pathname) ||
          this.publication(url) !== undefined ||
          /^\/api\/admin\/media(?:-folders)?\/[^/]+(?:\/(?:release|trash|restore))?$/.test(
            url.pathname,
          ))) ||
      (url.origin === this.pickerOrigin && url.pathname === '/api/admin/media')
    );
  }

  private publication(url: URL): string | undefined {
    if (url.origin !== this.origin) return undefined;
    return /^\/api\/admin\/blog\/posts\/([^/]+)\/publish$/.exec(url.pathname)?.[1];
  }

  public postVersion(id: string): number {
    const version = this.versions.get(id);
    if (!version) throw new Error('Missing post revision.');
    return version;
  }

  public folderVersion(id: string, current: unknown): number {
    this.requireOwned('folder', id);
    const version = this.folderVersions.get(id);
    if (
      !version ||
      !current ||
      typeof current !== 'object' ||
      !('id' in current) ||
      current.id !== id ||
      !('version' in current) ||
      current.version !== version
    )
      throw new Error('Owned folder changed; refusing fixture cleanup.');
    return version;
  }

  public imageRevision(id: string): ImageRevision {
    const image = this.images.get(id);
    if (!image) throw new Error('Missing image revision.');
    return image;
  }

  // A read or a no-op on a newer version is never a receipt for our own edit.
  private advance(item: ImageRevision, sent?: number): void {
    const previous = this.images.get(item.id);
    if (previous && previous.version === sent && item.version === sent + 1)
      this.images.set(item.id, item);
  }

  private async mediaWrite(url: URL, reply: APIResponse, body: Mutation): Promise<void> {
    if (url.origin !== this.origin || reply.status() !== 200) return;
    const folder = /^\/api\/admin\/media-folders\/([^/]+)$/.exec(url.pathname)?.[1];
    if (folder && body.version !== undefined && this.folderVersions.get(folder) === body.version) {
      const item = (await reply.json()) as Revision;
      if (item.id === folder && item.version === body.version + 1)
        this.folderVersions.set(folder, item.version);
    }
    if (folder && url.searchParams.get('recursive') === 'true' && this.ids.folder.has(folder)) {
      // Removing the nested folder trashes its files, advancing each once.
      for (const image of this.images.values()) {
        if (image.folderId === folder)
          this.advance(
            {
              ...image,
              folderId: null,
              trashed: true,
              releaseRevision: image.releaseRevision + (image.trashed ? 0 : 1),
              version: image.version + 1,
            },
            image.version,
          );
      }
    }
    const target = /^\/api\/admin\/media\/([^/]+)(?:\/(?:release|trash|restore))?$/.exec(
      url.pathname,
    )?.[1];
    if (!target) return;
    if (target.startsWith('bulk-')) {
      const { results } = (await reply.json()) as {
        results: { id: string; status: string; item?: ImageRevision }[];
      };
      for (const { id, status, item } of results) {
        if (status === 'ok' && item?.id === id)
          this.advance(item, body.items?.find(row => row.id === id)?.version);
      }
    } else if (this.images.has(target) && body.version !== undefined) {
      const item = (await reply.json()) as ImageRevision;
      if (item.id === target) this.advance(item, body.version);
    }
  }

  public track<T>(operation: Promise<T>): Promise<T> {
    this.pending.add(operation);
    const done = (): void => {
      this.pending.delete(operation);
    };
    void operation.then(done, done);
    return operation;
  }

  public create(request: Promise<APIResponse>, body: Mutation = {}): Promise<APIResponse> {
    return this.track(
      request.then(async reply => {
        const url = new URL(reply.url());
        await this.mediaWrite(url, reply, body);
        const published = this.publication(url);
        if (published && reply.status() === 200 && this.versions.has(published)) {
          const { id, version, releasedMediaIds } = (await reply.json()) as Revision & {
            releasedMediaIds?: string[];
          };
          if (id !== published || version !== this.postVersion(id) + 1)
            throw new Error('Unexpected published post revision.');
          this.versions.set(id, version);
          // A concurrent release makes publication a successful no-op for that image.
          const released = new Set(Array.isArray(releasedMediaIds) ? releasedMediaIds : []);
          for (const row of body.releaseMedia ?? []) {
            const image = this.images.get(row.id);
            if (image && released.has(row.id))
              this.advance(
                { ...image, releaseRevision: image.releaseRevision + 1, version: row.version + 1 },
                row.version,
              );
          }
        }
        const create = creates.find(
          item => item.path === url.pathname && item.status === reply.status(),
        );
        if (this.matches(url) && create) {
          const item = (await reply.json()) as ImageRevision;
          const { id, version } = item;
          if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
            throw new Error('Missing fixture creation ID.');
          if (create.kind === 'folder') {
            if (version !== 1) throw new Error('Unexpected initial folder revision.');
            this.folderVersions.set(id, version);
          }
          if (create.kind === 'post') {
            if (version !== 1) throw new Error('Unexpected initial post revision.');
            this.versions.set(id, version);
          }
          if (create.kind === 'image') {
            if (version !== 1) throw new Error('Unexpected initial image revision.');
            this.images.set(id, item);
          }
          this.ids[create.kind].add(id);
        }
        return reply;
      }),
    );
  }

  public requireOwned(kind: Kind, id: string): void {
    if (!this.ids[kind].has(id)) throw new Error('Unconfirmed journey ID.');
  }

  /** From here the placement receipt and its concurrency checks own deletion. */
  public handoffPost(id: string): void {
    this.requireOwned('post', id);
    this.ids.post.delete(id);
  }

  public async settle(): Promise<void> {
    await Promise.allSettled(this.pending);
  }

  public async remove(removers: Removers): Promise<void> {
    await this.settle();
    const errors: unknown[] = [];
    for (const kind of ['post', 'image', 'folder'] as const) {
      // Parents are created first. Never confirm recursive deletion.
      for (const id of [...this.ids[kind]].reverse()) {
        try {
          await removers[kind](id);
          this.ids[kind].delete(id);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (errors.length) throw new AggregateError(errors, 'Could not remove journey records.');
  }
}

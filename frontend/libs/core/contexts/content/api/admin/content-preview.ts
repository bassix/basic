import { Injectable, inject } from '@angular/core';
import { type Locale } from '@basic/i18n';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../../api/api-client';
import type { PreviewBlock } from '../page-types';

import type { PageBlock } from './block-types';

export type { PreviewBlock } from '../page-types';

export interface BlogPreview {
  readonly bodyHtml: string;
}

export interface BlogBlocksPreview {
  readonly blocks: readonly PreviewBlock[];
}

/** Unsaved source uses the blog renderer and blog.write, independently of legal-document permissions. */
@Injectable({ providedIn: 'root' })
export class ContentPreviewApi {
  private readonly api = inject(ApiClient);

  public render(locale: Locale, bodyMarkdown: string): Observable<BlogPreview> {
    return this.api.post('/api/admin/blog/preview', { locale, bodyMarkdown });
  }

  /** Unsaved blocks, validated like a save and projected like the public page of one language; stores nothing. */
  public renderBlocks(locale: Locale, blocks: readonly PageBlock[]): Observable<BlogBlocksPreview> {
    return this.api.post('/api/admin/blog/blocks-preview', { locale, blocks });
  }
}

import { isPlatformServer } from '@angular/common';
import {
  Injectable,
  InjectionToken,
  PLATFORM_ID,
  TransferState,
  inject,
  makeStateKey,
} from '@angular/core';

interface HighlightModule {
  highlightCode(body: HTMLElement, document: Document): string;
}

/** The factory is deliberately inert: importing RichText never imports highlight.js. */
export const CODE_HIGHLIGHTER = new InjectionToken<() => Promise<HighlightModule>>(
  'code highlighter',
  {
    providedIn: 'root',
    factory: () => () => import('./highlight-code'),
  },
);

interface HighlightedText {
  source: string;
  value: string;
}

const HIGHLIGHTED_TEXT = makeStateKey<HighlightedText[]>('bx-rich-text-code');

@Injectable({ providedIn: 'root' })
export class CodeHighlighting {
  private readonly load = inject(CODE_HIGHLIGHTER);
  private readonly state = inject(TransferState);
  private readonly server = isPlatformServer(inject(PLATFORM_ID));
  private readonly pending = new Map<string, Promise<string>>();

  /** Exact source matching avoids cache collisions and provides the SSR markup on the first hydration render. */
  public cached(source: string): string | undefined {
    return this.state.get(HIGHLIGHTED_TEXT, []).find(entry => entry.source === source)?.value;
  }

  public highlight(source: string, document: Document): Promise<string> | undefined {
    const existing = this.pending.get(source);
    if (existing !== undefined) return existing;

    const inert = document.implementation.createHTMLDocument('');
    inert.body.innerHTML = source;
    if (inert.body.querySelector('pre > code') === null) return undefined;

    const result = this.load()
      .then(module => module.highlightCode(inert.body, inert))
      // A missing lazy chunk must not break an article or leave SSR waiting. Keep the sanitized source readable.
      .catch(() => source)
      .then(value => {
        if (this.server) {
          this.state.set(HIGHLIGHTED_TEXT, [
            ...this.state.get(HIGHLIGHTED_TEXT, []),
            { source, value },
          ]);
        }
        return value;
      });
    this.pending.set(source, result);
    // Share concurrent requests, without retaining every article visited in a long-lived browser session.
    void result.finally(() => this.pending.delete(source)).catch(() => undefined);
    return result;
  }
}

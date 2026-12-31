import { DOCUMENT } from '@angular/common';
import { Component, PLATFORM_ID, TransferState, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { CODE_HIGHLIGHTER, CodeHighlighting } from './code-highlighting';
import { RichText } from './rich-text';

const SOURCE = '<pre><code class="language-json">{"ready":true}</code></pre>';
const HIGHLIGHTED =
  '<pre><code class="language-json hljs">{<span class="hljs-attr">"ready"</span>:true}</code></pre>';

@Component({
  imports: [RichText],
  template: '<bx-rich-text [html]="html()" />',
})
class Host {
  public readonly html = signal(SOURCE);
}

describe('lazy code highlighting', () => {
  it('keeps sanitized code readable if the lazy chunk cannot load', async () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CODE_HIGHLIGHTER,
          useValue: () => Promise.reject(new Error('unavailable chunk')),
        },
      ],
    });
    expect(await TestBed.inject(CodeHighlighting).highlight(SOURCE, TestBed.inject(DOCUMENT))).toBe(
      SOURCE,
    );
  });
  it('loads nothing for prose, inline code or code that is not a direct child of pre', () => {
    const load = jest.fn();
    TestBed.configureTestingModule({
      providers: [{ provide: CODE_HIGHLIGHTER, useValue: load }],
    });
    const highlighting = TestBed.inject(CodeHighlighting);
    for (const source of [
      '<p>Text</p>',
      '<p><code>const a = 1</code></p>',
      '<pre><b><code>x</code></b></pre>',
    ]) {
      expect(highlighting.highlight(source, TestBed.inject(DOCUMENT))).toBeUndefined();
    }
    expect(load).not.toHaveBeenCalled();
  });

  it('shares concurrent loads and transfers the exact completed server markup', async () => {
    const highlightCode = jest.fn(() => HIGHLIGHTED);
    const load = jest.fn(() => Promise.resolve({ highlightCode }));
    TestBed.configureTestingModule({
      providers: [
        { provide: CODE_HIGHLIGHTER, useValue: load },
        { provide: PLATFORM_ID, useValue: 'server' },
      ],
    });
    const highlighting = TestBed.inject(CodeHighlighting);
    const document = TestBed.inject(DOCUMENT);
    const first = highlighting.highlight(SOURCE, document);
    expect(highlighting.highlight(SOURCE, document)).toBe(first);
    expect(await first).toBe(HIGHLIGHTED);
    expect(load).toHaveBeenCalledTimes(1);
    expect(highlighting.cached(SOURCE)).toBe(HIGHLIGHTED);
    expect(highlighting.cached(`${SOURCE} `)).toBeUndefined();
    expect(TestBed.inject(TransferState).toJson()).toContain('hljs-attr');
  });

  it('waits for highlighting during SSR and reuses it on the first browser render without importing', async () => {
    const load = jest.fn(() => Promise.resolve({ highlightCode: () => HIGHLIGHTED }));
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: CODE_HIGHLIGHTER, useValue: load },
        { provide: PLATFORM_ID, useValue: 'server' },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.body')?.innerHTML).toBe(HIGHLIGHTED);
    const state = TestBed.inject(TransferState);
    TestBed.resetTestingModule();

    const browserLoad = jest.fn();
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: CODE_HIGHLIGHTER, useValue: browserLoad },
        { provide: TransferState, useValue: state },
      ],
    });
    await useLanguage();
    const browser = TestBed.createComponent(Host);
    browser.detectChanges();
    expect((browser.nativeElement as HTMLElement).querySelector('.body')?.innerHTML).toBe(
      HIGHLIGHTED,
    );
    await settle(browser);
    expect(browserLoad).not.toHaveBeenCalled();
  });

  it('cleans before loading and ignores a late result after the input changes', async () => {
    let finish: ((value: { highlightCode: (body: HTMLElement) => string }) => void) | undefined;
    const load = jest.fn(
      () =>
        new Promise<{ highlightCode: (body: HTMLElement) => string }>(resolve => {
          finish = resolve;
        }),
    );
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), { provide: CODE_HIGHLIGHTER, useValue: load }],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.html.set(
      `${SOURCE}<script>alert(1)</script><p style="color:red" onclick="alert(2)">Safe</p>`,
    );
    fixture.detectChanges();
    const highlightCode = jest.fn((body: HTMLElement) => {
      expect(body.querySelector('script, [style], [onclick]')).toBeNull();
      return HIGHLIGHTED;
    });
    fixture.componentInstance.html.set('<p>New prose</p>');
    fixture.detectChanges();
    finish?.({ highlightCode });
    await settle(fixture);
    expect(highlightCode).toHaveBeenCalledTimes(1);
    expect((fixture.nativeElement as HTMLElement).querySelector('.body')?.innerHTML).toBe(
      '<p>New prose</p>',
    );
  });

  it.each(['browser', 'server'])(
    'keeps table scrolling after asynchronous HTML replacement on %s',
    async platform => {
      const load = (): Promise<{ highlightCode: (body: HTMLElement) => string }> =>
        Promise.resolve({
          highlightCode: body =>
            body.innerHTML.replace('true', '<span class="hljs-literal">true</span>'),
        });
      TestBed.configureTestingModule({
        providers: [
          provideCoreTexts(),
          { provide: CODE_HIGHLIGHTER, useValue: load },
          { provide: PLATFORM_ID, useValue: platform },
        ],
      });
      await useLanguage();
      const fixture = TestBed.createComponent(Host);
      fixture.componentInstance.html.set(
        `${SOURCE}<table><tbody><tr><td>Value</td></tr></tbody></table>`,
      );
      await settle(fixture);
      await settle(fixture);
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('code .hljs-literal')?.textContent).toBe('true');
      expect(root.querySelectorAll('.table-scroll > table')).toHaveLength(1);
      expect(root.querySelector('.table-scroll')?.getAttribute('tabindex')).toBe('0');
    },
  );
});

import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';

import { highlightCode } from './highlight-code';
import { cleanRichText } from './sanitize';

function render(html: string): HTMLElement {
  const document = TestBed.inject(DOCUMENT);
  const inert = document.implementation.createHTMLDocument('');
  inert.body.innerHTML = cleanRichText(html, document);
  inert.body.innerHTML = highlightCode(inert.body, inert);
  return inert.body;
}

describe('rich-text syntax tokens', () => {
  it.each([
    ['php', 'PHP', '&lt;?php echo "hello";'],
    ['ts', 'TypeScript', 'const ready: boolean = true;'],
    ['js', 'JavaScript', 'const ready = true;'],
    ['yml', 'YAML', 'ready: true'],
    ['sh', 'Bash', 'echo "hello"'],
    ['json', 'JSON', '{"ready":true}'],
    ['html', 'HTML', '&lt;div class="ready"&gt;hello&lt;/div&gt;'],
    ['twig', 'Twig', '{% if ready %}{{ title }}{% endif %}'],
    ['sql', 'SQL', 'SELECT title FROM pages WHERE id = 1;'],
    ['css', 'CSS', '.ready { color: red; }'],
  ])('supports %s and its display name with class-only spans', (language, caption, source) => {
    const root = render(`<pre><code class="language-${language}">${source}</code></pre>`);
    expect(root.querySelector('.code-language')?.textContent).toBe(caption);
    expect(root.querySelectorAll('pre > code.hljs span[class]').length).toBeGreaterThan(0);
    for (const element of Array.from(root.querySelectorAll('code *'))) {
      expect(element.localName).toBe('span');
      expect(Array.from(element.attributes).map(attribute => attribute.name)).toEqual(['class']);
    }
    expect(root.querySelector('[style]')).toBeNull();
  });

  it('keeps decoded source inert and preserves it exactly through repeated highlighting', () => {
    const source = '&lt;script&gt;alert("canary")&lt;/script&gt; &amp; &quot; &#39;';
    const root = render(`<pre><code class="language-html">${source}</code></pre>`);
    const text = root.querySelector('code')?.textContent;
    expect(text).toBe('<script>alert("canary")</script> & " \'');
    expect(root.querySelector('script')).toBeNull();
    const repeated = render(
      `<pre><code class="language-html">${root.querySelector('code')?.innerHTML}</code></pre>`,
    );
    expect(repeated.querySelector('code')?.textContent).toBe(text);
    expect(repeated.querySelectorAll('.code-language')).toHaveLength(1);
  });

  it('detects unfenced code without a caption and leaves unknown fences and inline code plain', () => {
    const root = render(
      '<pre><code>const ready = true;</code></pre><pre><code class="language-unknown">&lt;b&gt;x&lt;/b&gt;</code></pre><p><code>const inline = true;</code></p>',
    );
    expect(root.querySelector('.code-language')).toBeNull();
    expect(root.querySelector('pre:first-child .hljs-keyword')?.textContent).toBe('const');
    expect(root.querySelector('code.language-unknown')?.innerHTML).toBe('&lt;b&gt;x&lt;/b&gt;');
    expect(root.querySelector('p > code')?.innerHTML).toBe('const inline = true;');
  });
});

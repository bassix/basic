import { cleanRichText } from './sanitize';

describe('the editorial HTML policy', () => {
  it('retains editorial structure, safe IDs, classes, accessibility attributes and image candidates', () => {
    const html = cleanRichText(
      '<article id="bx-content-story" class="editorial" lang="en" dir="ltr" title="Story" aria-label="Story">' +
        '<header><h2>Title</h2></header><section><aside><nav>Index</nav></aside><div class="bx-post-gallery"><span>Text</span></div>' +
        '<details open><summary>More</summary><dl><dt>Term</dt><dd>Definition</dd></dl></details>' +
        '<figure class="bx-post-image bx-post-image-full"><img src="/media/a.webp" srcset="/media/a.webp 640w, https://example.org/b.webp 1280w" alt="Photo" width="640" height="480"><figcaption>Photo</figcaption></figure>' +
        '<table><caption>Data</caption><colgroup><col span="2"></colgroup><thead><tr><th>A</th></tr></thead><tbody><tr><td>B</td></tr></tbody><tfoot><tr><td>C</td></tr></tfoot></table>' +
        '<p><b>B</b><i>I</i><u>U</u><s>S</s><del>D</del><ins>I</ins><mark>M</mark><small>S</small><sub>S</sub><sup>S</sup><abbr>A</abbr><cite>C</cite><q>Q</q><kbd>K</kbd><samp>S</samp><var>V</var><time>T</time><dfn>D</dfn></p></section><footer>End</footer></article>',
      document,
    );

    for (const tag of [
      'article',
      'header',
      'section',
      'aside',
      'nav',
      'div',
      'span',
      'details',
      'summary',
      'dl',
      'dt',
      'dd',
      'figure',
      'figcaption',
      'table',
      'caption',
      'colgroup',
      'thead',
      'tbody',
      'tfoot',
      'footer',
      'b',
      'i',
      'u',
      's',
      'del',
      'ins',
      'mark',
      'small',
      'sub',
      'sup',
      'abbr',
      'cite',
      'q',
      'kbd',
      'samp',
      'var',
      'time',
      'dfn',
    ]) {
      expect(html).toContain(`</${tag}>`);
    }
    expect(html).toContain('id="bx-content-story"');
    expect(html).toContain('class="editorial"');
    expect(html).toContain('aria-label="Story"');
    expect(html).toContain('srcset="/media/a.webp 640w, https://example.org/b.webp 1280w"');
  });

  it('keeps only the inert merged-mobile flag on trusted operator placeholders', () => {
    const marker = '<span class="bx-contact" data-kind="mobile" data-whatsapp="true"></span>';
    expect(cleanRichText(marker, document)).toBe(marker);
    for (const html of [
      marker.replace('mobile', 'phone'),
      marker.replace('bx-contact', 'editorial'),
      marker.replace('data-whatsapp="true"', 'data-whatsapp="false"'),
      marker.replace('data-whatsapp', 'data-parts="MTIzNA==" data-whatsapp'),
    ]) {
      expect(cleanRichText(html, document)).not.toContain('data-whatsapp');
    }
  });

  it.each(['/media/a.webp 1x, https://example.org/b.webp 2x', '/media/a.webp'])(
    'keeps raw image candidates but refuses them for generated blog images: %s',
    value => {
      const image = `<img src="/media/a.webp" srcset="${value}">`;
      expect(cleanRichText(image, document)).toContain(`srcset="${value}"`);
      expect(cleanRichText(image, document, true)).toBe('<img src="/media/a.webp">');
      expect(cleanRichText(`<picture><source srcset="${value}"></picture>`, document, true)).toBe(
        '<picture><source></picture>',
      );
    },
  );

  it.each([
    '/media/a.webp 1x, javascript:alert(1) 2x',
    '/media/a.webp 1x, //evil.example/b.webp 2x',
    '/media/a.webp 0x',
    '',
    Array.from({ length: 33 }, () => '/media/a.webp 1x').join(', '),
  ])('drops the complete unsafe or malformed raw candidate list: %s', value => {
    expect(cleanRichText(`<img srcset="${value}">`, document)).toBe('<img>');
  });

  it('drops raw candidate lists exceeding the length limit', () => {
    const value = `/media/${'a'.repeat(16384)}.webp 1x`;
    expect(cleanRichText(`<img srcset="${value}">`, document)).toBe('<img>');
  });

  it('drops unsafe IDs and links, style, active content and every form control', () => {
    const html = cleanRichText(
      '<div id="location" style="color:red" onclick="attack()">Safe</div><h2 id="bx-content-bad.dot">Bad ID</h2>' +
        '<script>attack()</script><style>attack{display:none}</style><svg onload="attack()"></svg><math><mi>attack</mi></math>' +
        '<iframe>attack</iframe><object>attack</object><embed src="/attack"><form><input><button>attack</button></form>' +
        '<input type="checkbox"><select><option>attack</option></select><textarea>attack</textarea>' +
        '<base href="/attack"><meta content="attack"><link href="/attack">' +
        '<a href="javascript:attack()" class="admin-only">Bad</a><a href="mailto:mail@example.invalid">Contact</a>' +
        '<a href="tel:+492117654321">Call</a><a href="/en/contact" class="bx-button" rel="opener">Good</a>' +
        '<img src="javascript:attack()" onerror="attack()"><img src="data:text/html,attack">' +
        '<img srcset="/media/a.webp 640w, //evil.example/b.webp 1280w">',
      document,
    );

    expect(html).not.toMatch(
      /attack|\son[a-z]+=|style=|id=|javascript:|data:|mailto:|tel:|srcset=|admin-only/,
    );
    expect(html).not.toMatch(
      /<(?:script|style|svg|math|iframe|object|embed|form|input|button|select|textarea|base|meta|link)\b/,
    );
    expect(html).toContain('<div>Safe</div>');
    expect(html).toContain(
      '<a href="/en/contact" class="bx-button" rel="noopener noreferrer">Good</a>',
    );
  });

  it.each([
    '//evil.example/a',
    '/\\evil.example/a',
    'foo/bar',
    'https://exam\nple.org/a',
    'data:image/png;base64,AAAA',
  ])('drops an unsafe image source and candidate: %s', value => {
    const html = cleanRichText(`<img src="${value}" srcset="${value} 640w">`, document);
    expect(html).not.toContain('src=');
    expect(html).not.toContain('srcset=');
  });
});

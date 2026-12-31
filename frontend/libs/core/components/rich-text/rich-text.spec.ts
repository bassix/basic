import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { provideHttpClient, withFetch } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef, Component, PLATFORM_ID, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { maskContact } from '@basic/api';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { RichText } from './rich-text';

const SPAN = (kind: string, label = ''): string =>
  `<span class="bx-contact" data-kind="${kind}">${label}</span>`;
const INLINE = (kind: 'email' | 'phone', value: string): string =>
  `<span class="bx-contact" data-kind="${kind}" data-parts="${maskContact(kind, value).parts.join(',')}"></span>`;
declare const globalThis: { ngServerMode?: boolean };
const OPERATOR = {
  legalName: 'Ada Studio GmbH',
  tradeName: null,
  contacts: {
    email: maskContact('email', 'info@example.com'),
    phone: maskContact('phone', '+49 221 4710142'),
    mobile: maskContact('mobile', '+49 151 5550199'),
    whatsapp: maskContact('whatsapp', '+49 151 5550143'),
  },
};

// the structure the Markdown pipeline and the news bodies (step 36) produce
const ARTICLE = `
<h2>Provider</h2><p>Text with <strong>strong</strong>, <em>em</em> and <a href="https://example.org/a" rel="noopener noreferrer">a link</a>.</p>
<table><thead><tr><th>Channel</th><th>Value</th></tr></thead><tbody><tr><td>E-mail</td><td>${SPAN('email')}</td></tr></tbody></table>
<pre><code>line one</code></pre>
<figure><img src="https://example.org/a.png" alt="A"><figcaption>Caption</figcaption></figure>
<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> open</li></ul>`;

@Component({
  imports: [RichText],
  template: '<bx-rich-text [html]="html()" [responsiveMedia]="responsiveMedia()" />',
})
class Host {
  public readonly html = signal(ARTICLE);
  public readonly responsiveMedia = signal(false);
}

interface Rendered {
  fixture: ComponentFixture<Host>;
  host: Host;
  root: HTMLElement;
}

async function render(html = ARTICLE, responsiveMedia = false): Promise<Rendered> {
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideHttpClient(withFetch()),
      provideHttpClientTesting(),
      { provide: PLATFORM_ID, useValue: globalThis.ngServerMode ? 'server' : 'browser' },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(Host);

  fixture.componentInstance.html.set(html);
  fixture.componentInstance.responsiveMedia.set(responsiveMedia);
  await settle(fixture);
  // the contact links share one `GET /api/operator`
  for (const request of TestBed.inject(HttpTestingController).match('/api/operator')) {
    request.flush(OPERATOR);
  }
  await settle(fixture);

  return { fixture, host: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
}

describe('RichText', () => {
  it('keeps inline contacts masked on the server and retains the no-JavaScript fallback', async () => {
    globalThis.ngServerMode = true;
    try {
      const { root } = await render(
        `<p>${INLINE('email', 'canary-content-7f3a@example.invalid')} ${INLINE('phone', '+49 211 7654321')}</p>`,
      );

      expect(root.querySelectorAll('span.bx-contact[data-parts]')).toHaveLength(2);
      expect(root.querySelector('bx-contact-link')).toBeNull();
      expect(root.innerHTML).not.toContain('canary-content-7f3a@example.invalid');
      expect(root.innerHTML).not.toContain('+49 211 7654321');
      expect(root.querySelector('noscript a')?.getAttribute('href')).toBe('/en/contact');
      TestBed.inject(HttpTestingController).expectNone('/api/operator');
    } finally {
      delete globalThis.ngServerMode;
    }
  });

  it('decodes inline mail and telephone links after hydration, including newly rendered content', async () => {
    const { root, host, fixture } = await render(
      `<p>${INLINE('email', 'canary-content-7f3a@example.invalid')} ${INLINE('phone', '0049 211 7654321')}</p>`,
    );
    const links = Array.from(
      root.querySelectorAll<HTMLAnchorElement>('a[href^="mailto:"], a[href^="tel:"]'),
    );

    expect(links.map(link => link.getAttribute('href'))).toEqual([
      'mailto:canary-content-7f3a@example.invalid',
      'tel:+492117654321',
    ]);
    expect(links.map(link => link.textContent)).toEqual([
      'canary-content-7f3a@example.invalid',
      '0049 211 7654321',
    ]);
    expect(links.map(link => link.getAttribute('rel'))).toEqual([
      'noopener noreferrer',
      'noopener noreferrer',
    ]);
    TestBed.inject(HttpTestingController).expectNone('/api/operator');
    host.html.set(`<p>${INLINE('phone', '(0211) 123 45 67')}</p>`);
    await settle(fixture);
    expect(root.querySelector('p > a')?.getAttribute('href')).toBe('tel:02111234567');
    expect(root.querySelector('p > a')?.textContent).toBe('(0211) 123 45 67');
  });

  it('leaves malformed parts and unsupported inline kinds inert', async () => {
    const { root } = await render(
      '<span class="bx-contact" data-kind="email" data-parts="////"></span><span class="bx-contact" data-kind="fax" data-parts="YQ=="></span>',
    );

    expect(root.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(root.querySelector('a[href^="tel:"]')).toBeNull();
  });

  const picture = `<figure class="bx-post-image bx-post-image-left"><picture>
    <source type="image/webp" srcset="/media/photo/480.webp 480w, /media/photo/960.webp 960w" sizes="(min-width: 48rem) 22.5rem, 100vw">
    <img src="/media/photo/960.webp" srcset="/media/photo/480.webp 480w, /media/photo/960.webp 960w" sizes="(min-width: 48rem) 22.5rem, 100vw" width="960" height="640" alt="" loading="lazy" decoding="async">
    </picture><figcaption>An explicit caption.</figcaption></figure>`;

  it('keeps the generic and legal allowlist unchanged when responsive media is not enabled', async () => {
    const { root } = await render(picture);
    expect(root.querySelector('picture')).toBeNull();
    expect(root.querySelector('source')).toBeNull();
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('figcaption')?.textContent).toBe('An explicit caption.');
  });

  it('retains the generated blog picture, responsive dimensions and explicit empty alt only when enabled', async () => {
    const { root } = await render(picture, true);
    expect(root.querySelector('.body')?.classList.contains('responsive-media')).toBe(true);
    const source = find(root, 'picture source');
    const image = find(root, 'picture img');
    expect(source.getAttribute('type')).toBe('image/webp');
    expect(source.getAttribute('srcset')).toBe(
      '/media/photo/480.webp 480w, /media/photo/960.webp 960w',
    );
    expect(image.getAttribute('srcset')).toBe(source.getAttribute('srcset'));
    expect(image.getAttribute('sizes')).toBe('(min-width: 48rem) 22.5rem, 100vw');
    expect(image.getAttribute('width')).toBe('960');
    expect(image.getAttribute('height')).toBe('640');
    expect(image.getAttribute('alt')).toBe('');
    expect(image.getAttribute('loading')).toBe('lazy');
    expect(image.getAttribute('decoding')).toBe('async');
  });

  it('rejects unsafe media candidates, MIME, sizes and events after inert HTML entity decoding', async () => {
    const { root } = await render(
      `<picture><source type="text/html" srcset="javascript:alert(1) 480w">
      <img src="javascript:alert(1)" srcset="/media/photo/480.webp 480w, jav&#x61;script:alert(1) 960w"
      sizes="url(https://example.org)" loading="eager" decoding="sync" onerror="alert(1)" style="display:none" alt="Text"></picture>`,
      true,
    );
    expect(
      root.querySelectorAll(
        '[src], [srcset], [sizes], [type], [onerror], [style], [loading], [decoding]',
      ),
    ).toHaveLength(0);
    expect(find(root, 'img').getAttribute('alt')).toBe('Text');
  });

  it('keeps a site path and a button link, and drops protocol-relative and backslash targets', async () => {
    const { root } = await render(
      '<p><a href="/en/contact" class="bx-button">a</a><a href="//evil.example/x">b</a><a href="/\\evil.example">c</a>' +
        '<a href="/&#9;/evil.example">d</a><a href="/&#10;/evil.example">e</a><a href="&#1;//evil.example">f</a>' +
        '<a href="javascript:alert(1)">g</a><a href="data:text/html,x">h</a></p>',
    );
    const links = Array.from(root.querySelectorAll('a'));

    expect(links.map(link => link.getAttribute('href'))).toEqual([
      '/en/contact',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(links[0]?.className).toBe('bx-button');
  });

  it('keeps headings, links, table, code block and figure with caption', async () => {
    const { root } = await render();

    expect(find(root, 'h2').textContent).toBe('Provider');
    expect(find(root, 'a').getAttribute('href')).toBe('https://example.org/a');
    expect(find(root, 'table th').textContent).toBe('Channel');
    expect(find(root, 'pre code').textContent).toBe('line one');
    expect(find(root, 'figure figcaption').textContent).toBe('Caption');
    expect(find(root, 'figure img').getAttribute('src')).toBe('https://example.org/a.png');
    expect(root.querySelector('input')).toBeNull();
  });

  it('keeps the provider address from legal prose, including its line breaks', async () => {
    const { root } = await render(
      '<address>Example Studio<br>Sample Street 1<br>12345 Sample City</address>',
    );

    expect(find(root, '.body > address').innerHTML).toBe(
      'Example Studio<br>Sample Street 1<br>12345 Sample City',
    );
  });

  it('keeps GFM strikethrough, autolinks and task checkboxes read-only', async () => {
    const { root } = await render(
      '<p><del>Outdated</del> <s>Superseded</s> <a href="https://www.example.org">www.example.org</a></p>' +
        '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" checked disabled> Done</li>' +
        '<li class="task-list-item"><p><input type="checkbox" disabled> Open</p></li></ul>',
    );

    expect(find(root, 'del').textContent).toBe('Outdated');
    expect(find(root, 's').textContent).toBe('Superseded');
    expect(find(root, 'a').getAttribute('href')).toBe('https://www.example.org');
    expect(root.querySelectorAll('ul.contains-task-list > li.task-list-item')).toHaveLength(2);
    const inputs = Array.from(root.querySelectorAll<HTMLInputElement>('input'));

    expect(inputs.map(input => input.checked)).toEqual([true, false]);
    expect(inputs.map(input => input.disabled)).toEqual([true, true]);
    inputs[0]?.click();
    expect(inputs.map(input => input.checked)).toEqual([true, false]);
  });

  it.each([false, true])(
    'keeps GFM table alignment in the styled scroll region (responsive media: %s)',
    async responsiveMedia => {
      // HTML emitted for a pipe table with left, right and centre-aligned columns by the backend renderer.
      const { root } = await render(
        '<table><thead><tr><th align="left">Item</th><th align="right">Count</th>' +
          '<th align="center">Share</th></tr></thead><tbody><tr><td align="left">Safe</td>' +
          '<td align="right" style="color:red" onclick="evil()">2</td><td align="center">50%</td>' +
          '</tr><tr><td align="justify">Invalid</td></tr></tbody></table>' +
          '<p align="right">Text</p><script>evil()</script>',
        responsiveMedia,
      );
      const region = find(root, 'bx-rich-text .body > .table-scroll');

      expect(region.getAttribute('role')).toBe('group');
      expect(region.getAttribute('tabindex')).toBe('0');
      expect(region.getAttribute('aria-label')).toBe('Table, scrollable');
      expect(region.querySelectorAll(':scope > table > thead > tr > th')).toHaveLength(3);
      expect(
        Array.from(region.querySelectorAll('th, tbody tr:first-child td')).map(cell =>
          cell.getAttribute('align'),
        ),
      ).toEqual(['left', 'right', 'center', 'left', 'right', 'center']);
      expect(find(root, 'td[align="right"]').textContent).toBe('2');
      expect(root.querySelectorAll('.table-scroll')).toHaveLength(1);
      expect(
        root.querySelector('p[align], td[align="justify"], [style], [onclick], script'),
      ).toBeNull();
    },
  );

  it('replaces every contact placeholder by a contact link in the same table cell, decoded without a click', async () => {
    const { root } = await render();
    const cell = find(root, 'td:last-child');
    const link = find(cell, 'bx-contact-link[data-kind="email"] a');

    expect(root.querySelector('span.bx-contact')).toBeNull();
    expect(root.querySelector('button')).toBeNull();
    expect(link.getAttribute('href')).toBe('mailto:info@example.com');
    expect(link.textContent.trim()).toBe('info@example.com');
  });

  it('replaces each of the four kinds, in the text flow, and leaves an unknown kind as written', async () => {
    const html = `<p>A ${SPAN('email')} B ${SPAN('phone')} C ${SPAN('mobile')} D ${SPAN('whatsapp')} E ${SPAN('fax', 'Fax')}</p>`;
    const { root } = await render(html);

    expect(
      Array.from(root.querySelectorAll('p > bx-contact-link a')).map(link =>
        link.getAttribute('href'),
      ),
    ).toEqual([
      'mailto:info@example.com',
      'tel:+492214710142',
      'tel:+491515550199',
      'https://wa.me/491515550143',
    ]);
    expect(root.querySelectorAll('p > span.bx-contact')).toHaveLength(1);
    expect(find(root, 'p').textContent).toContain('A ');
    expect(find(root, 'p').textContent).toContain(' E Fax');
  });

  it('puts the note of the footer for visitors without JavaScript once after each block with contact links', async () => {
    const html = `<table><tbody><tr><td>${SPAN('email')}</td></tr><tr><td>${SPAN('phone')}</td></tr></tbody></table>
<p>Delivered in masked form.</p><p>Or ${SPAN('mobile')}</p><p>Unknown ${SPAN('fax')}</p>`;
    const { root } = await render(html);
    const notes = Array.from(root.querySelectorAll('.body > noscript'));

    expect(notes.map(note => note.previousElementSibling?.tagName)).toEqual(['DIV', 'P']);
    expect(notes[0]?.previousElementSibling?.classList.contains('table-scroll')).toBe(true);
    expect(notes[1]?.previousElementSibling?.textContent).toContain('Or');
    expect(notes.map(note => note.innerHTML)).toEqual(
      Array(2).fill(
        '<p>Contact details require JavaScript. <a href="/en/contact">Use the contact form.</a></p>',
      ),
    );
    // only inside noscript: no visible text asks for JavaScript while it runs
    expect(find(root, '.body').innerHTML.replace(/<noscript>.*?<\/noscript>/g, '')).not.toContain(
      'JavaScript',
    );
  });

  it('writes the note in the language of the page and none without a contact link', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideHttpClient(withFetch()), provideHttpClientTesting()],
    });
    await useLanguage('de');
    const fixture = TestBed.createComponent(Host);

    fixture.componentInstance.html.set(`<p>${SPAN('email')}</p>`);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;

    expect(find(root, 'noscript').innerHTML).toBe(
      '<p>Kontaktdaten erfordern JavaScript. <a href="/de/kontakt">Zum Kontaktformular.</a></p>',
    );

    fixture.componentInstance.html.set(`<p>No contact ${SPAN('fax')}</p>`);
    await settle(fixture);

    expect(root.querySelector('noscript')).toBeNull();
  });

  it('links the no-JavaScript note to the Spanish contact address', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideHttpClient(withFetch()), provideHttpClientTesting()],
    });
    await useLanguage('es');
    const fixture = TestBed.createComponent(Host);

    fixture.componentInstance.html.set(`<p>${SPAN('email')}</p>`);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;

    expect(find(root, 'noscript a').getAttribute('href')).toBe('/es/contacto');
  });

  it('reads the operator once for all its links and sends no other request', async () => {
    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), provideHttpClient(withFetch()), provideHttpClientTesting()],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(Host);
    const http = TestBed.inject(HttpTestingController);

    fixture.componentInstance.html.set(`<p>${SPAN('email')} ${SPAN('phone')}</p>`);
    await settle(fixture);
    http.expectOne('/api/operator').flush(OPERATOR);
    await settle(fixture);

    expect(
      (fixture.nativeElement as HTMLElement).querySelectorAll('bx-contact-link a'),
    ).toHaveLength(2);
    http.verify();
  });

  it('replaces the contact links when the string changes and destroys the old ones', async () => {
    const { fixture, host, root } = await render(`<p>${SPAN('email')}${SPAN('phone')}</p>`);
    const views = TestBed.inject(ApplicationRef).viewCount;

    host.html.set(`<p>${SPAN('mobile')}</p>`);
    await settle(fixture);

    expect(root.querySelectorAll('bx-contact-link')).toHaveLength(1);
    expect(TestBed.inject(ApplicationRef).viewCount).toBe(views - 1);

    host.html.set('<p>no placeholder</p>');
    await settle(fixture);

    expect(root.querySelectorAll('bx-contact-link')).toHaveLength(0);
    expect(TestBed.inject(ApplicationRef).viewCount).toBe(views - 2);
  });

  it('destroys the contact links with the component', async () => {
    const { fixture } = await render(`<p>${SPAN('email')}</p>`);
    const views = TestBed.inject(ApplicationRef).viewCount;

    fixture.destroy();

    expect(TestBed.inject(ApplicationRef).viewCount).toBeLessThan(views);
  });
});

describe('RichText does not run what it is given', () => {
  const HOSTILE = [
    '<p>safe</p>',
    '<img src="x" onerror="window.pwned()">',
    '<script>window.pwned()</script>',
    '<a href="javascript:window.pwned()">js</a>',
    '<a href="data:text/html,x">data</a>',
    '<p onclick="window.pwned()" style="color:red">p</p>',
    '<iframe src="https://example.org"></iframe>',
    '<svg onload="window.pwned()"><circle/></svg>',
    '<math><mi>x</mi></math>',
    '<form action="https://example.org"><button>go</button></form>',
    '<input type="text" value="x" onfocus="window.pwned()" autofocus>',
    '<!-- comment --><style>p{color:red}</style>',
  ].join('');

  afterEach(() => delete (window as { pwned?: unknown }).pwned);

  it('runs no script and no event handler and removes them from the markup', async () => {
    const pwned = jest.fn();

    (window as unknown as { pwned: () => void }).pwned = pwned;
    const { fixture, root } = await render(HOSTILE);

    await new Promise(resolve => setTimeout(resolve, 20));
    await settle(fixture);

    expect(pwned).not.toHaveBeenCalled();
    expect(root.querySelector('script, iframe, svg, math, form, style, button')).toBeNull();
    expect(find(root, '.body').innerHTML).not.toMatch(
      /\son[a-z]+=|javascript:|data:text|style=|<!--/i,
    );
    expect(find(root, 'p').textContent).toBe('safe');
  });

  it('keeps only HTTPS and site paths; contact links require decoding', async () => {
    const { root } = await render(
      [
        '<a href="http://example.org/a">http</a>',
        '<a href="https://example.org/b">https</a>',
        '<a href="mailto:x@example.org">mail</a>',
        '<a href="tel:+000">tel</a>',
        '<a href="/en/privacy">relative</a>',
        '<img src="http://example.org/a.png" alt="plain">',
        '<img src="https://example.org/a.png" alt="secure">',
        '<a href="foo/bar" class="admin-only">bare path</a>',
        '<img src="//evil.example/a.png"><img src="/\\\\evil.example/a.png">',
        '<img src="data:image/png;base64,AAAA">',
      ].join(''),
    );

    expect(Array.from(root.querySelectorAll('a')).map(a => a.getAttribute('href'))).toEqual([
      null,
      'https://example.org/b',
      null,
      null,
      '/en/privacy',
      null,
    ]);
    expect(Array.from(root.querySelectorAll('img')).map(i => i.getAttribute('src'))).toEqual([
      null,
      'https://example.org/a.png',
      null,
      null,
      null,
    ]);
  });

  it('keeps data-kind only on the contact placeholder span.bx-contact', async () => {
    const { root } = await render(
      '<p><span data-kind="email">plain</span><b class="bx-contact" data-kind="email">bold</b></p>',
    );

    expect(root.querySelector('[data-kind]')).toBeNull();
    expect(root.querySelector('bx-contact-link')).toBeNull();
    expect(find(root, 'p').textContent).toBe('plainbold');
  });

  it('drops form controls outside task lists', async () => {
    const { root } = await render(
      '<ul><li><input type="checkbox" checked> done</li></ul>' +
        '<input type="text" value="x"><input><input type="TEXT"><input type="submit"><input type="hidden" name="a">',
    );
    const inputs = Array.from(root.querySelectorAll('input'));

    expect(inputs).toHaveLength(0);
  });

  it('forces forged task checkboxes disabled and strips all unrelated attributes and list classes', async () => {
    const { root } = await render(
      '<ul class="contains-task-list"><li class="task-list-item"><input type="CHECKBOX" checked name="x" value="x" class="admin" id="bx-content-input" aria-label="x" onclick="attack()"> Done</li>' +
        '<li class="task-list-item"><input type="text"><input><input type="hidden"></li></ul>' +
        '<ul class="contains-task-list admin"><li class="task-list-item admin"><input type="checkbox"></li></ul>' +
        '<li class="task-list-item"><input type="checkbox"></li><input type="checkbox" disabled>',
    );
    const inputs = Array.from(root.querySelectorAll<HTMLInputElement>('input'));

    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.disabled).toBe(true);
    expect(inputs[0]?.checked).toBe(true);
    expect(inputs[0]?.getAttribute('type')).toBe('checkbox');
    expect(
      Array.from(inputs[0]?.attributes ?? [])
        .map(attribute => attribute.name)
        .sort(),
    ).toEqual(['checked', 'disabled', 'type']);
    expect(root.querySelector('[class*="admin"]')).toBeNull();
    expect(root.querySelectorAll('ul.contains-task-list')).toHaveLength(1);
  });

  it('keeps the harmless parts next to the removed ones', async () => {
    const { root } = await render(HOSTILE);

    expect(root.querySelector('img')?.hasAttribute('onerror')).toBe(false);
    expect(root.querySelector('input')).toBeNull();
    expect(Array.from(root.querySelectorAll('a')).map(a => a.getAttribute('href'))).toEqual([
      null,
      null,
    ]);
  });
});

describe('the one place that trusts HTML', () => {
  const frontend = join(__dirname, '..', '..', '..', '..');
  const own = join('libs', 'core', 'components', 'rich-text', 'rich-text.ts');

  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const path = join(dir, entry.name);

      if (entry.isDirectory()) {
        return entry.name === 'node_modules' ? [] : sources(path);
      }

      return entry.name.endsWith('.spec.ts') ? [] : [path];
    });
  }

  it('is rich-text.ts: no other source file under apps, libs or e2e uses bypassSecurityTrust', () => {
    const users = ['apps', 'libs', 'e2e']
      .flatMap(dir => sources(join(frontend, dir)))
      .filter(path => readFileSync(path, 'utf8').includes('bypassSecurityTrust'))
      .map(path => path.slice(frontend.length + 1));

    expect(users).toEqual([own]);
  });
});

/**
 * The body of a content page as the Markdown pipeline delivers it: sections with a heading, a paragraph that opens with
 * bold text, ordered steps and a quote. Made-up text.
 */
export const CONTENT_PAGE_SAMPLE = `<h2>How a project runs</h2>
<p>We work in four steps, so you always know what happens next.</p>
<ol>
<li><strong>Analysis:</strong> we listen first and write down your goals.</li>
<li><strong>Design:</strong> you see the concept before any code is written.</li>
<li><strong>Build:</strong> we implement it and test it on real devices.</li>
</ol>
<p class="bx-content-lead"><strong>Good to know:</strong> every step ends with a review, and nothing goes live without your approval.</p>
<blockquote>
<p>Clear words, honest advice and a site that works.</p>
</blockquote>`;

export const CONTENT_PAGE_CARDS: readonly { title: string; teaser: string }[] = [
  { title: 'Web design', teaser: 'Layouts that look good and are easy to use on every device.' },
  { title: 'Hosting', teaser: 'A fast and secure base, monitored around the clock.' },
  { title: 'SEO', teaser: 'Content that search engines understand and visitors find.' },
];

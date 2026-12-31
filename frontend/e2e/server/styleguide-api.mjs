import { createServer } from 'node:http';

// The published pages of the content page references (e2e/visual/content-page.spec.ts): a Page with subpages, a Group
// overview and a post. The images are served by the spec (a browser route), the API only names them.
const image = name => ({
  alt: `Sample image ${name}`,
  variants: [{ url: `/fixture-media/${name}.svg`, width: 1600, height: 900, mime: 'image/jpeg' }],
});
const base = { locale: 'en', alternates: [], total: 0, page: 1, pages: 1 };
const detail = (title, excerpt, bodyHtml, publishedAt, teaserMedia) => ({
  id: title, locale: 'en', title, slug: title.toLowerCase().replaceAll(' ', '-'), excerpt, bodyHtml, publishedAt,
  teaserMediaId: null, teaserMedia, categoryIds: [], alternates: [], seo: { title: '', description: '', noindex: false, nofollow: false },
});
const card = (id, title, teaser, media) => ({ id, kind: 'page', title, teaser, path: `/en/services/${id}`, teaserMedia: media });
const body = `<h2>Your digital presence</h2>
<p>A website is far more than a business card. It is where your customers build trust and discover what you offer. We turn your ideas into clear, functional designs and work with you as a partner.</p>
<h2>How a project runs</h2>
<p>We work in four steps, so you always know what happens next:</p>
<ol>
<li><strong>Analysis and strategy:</strong> we start with a thorough conversation and write down your goals and your audience.</li>
<li><strong>Concept and design:</strong> you see the structure and the look before any code is written.</li>
<li><strong>Development and launch:</strong> we build a fast site, test every function and go live with you.</li>
<li><strong>Care and optimisation:</strong> after the launch we keep improving the content and the performance.</li>
</ol>
<p class="bx-content-lead"><strong>Good to know:</strong> every step ends with a review, and nothing goes live without your approval.</p>
<h3>Anna Example</h3>
<blockquote>
<p>Clear words, honest advice and a site that simply works.</p>
</blockquote>`;
const LEGAL = `<p>Provider information under section 5 of the Digital Services Act. This synthetic text only tests the layout.</p>
<h2>Provider</h2>
<address>Example Studio<br>Sample Street 1<br>12345 Sample City</address>
<p>Represented by the managing director.</p>
<h2>Contact</h2>
<ul><li>Form on the contact page</li><li>Reply by e-mail</li></ul>
<h2>Liability for content</h2>
<p>The contents were created with care. A guarantee for their correctness, completeness and topicality cannot be given.</p>`;
function contentPage(url) {
  const path = url.split('?')[0];
  if (path === '/api/legal/en/legal-notice') {
    return { slug: 'legal-notice', locale: 'en', title: 'Legal notice', bodyHtml: LEGAL, updatedAt: '2026-11-05T00:00:00Z' };
  }
  if (path === '/api/pages/en/services') {
    return { ...base, id: 'services', kind: 'page', name: 'Services', path: 'services', href: '/en/services', breadcrumbs: [{ name: 'Home', path: '/en' }, { name: 'Services', path: '/en/services' }], listing: 'blog', items: [],
      children: [card('web-design', 'Web design', 'Layouts that look good and are easy to use on every device.', image('web-design')), card('hosting', 'Managed hosting', 'A fast and secure base, monitored around the clock.', image('hosting')), card('seo', 'SEO', 'Content that search engines understand and visitors find.', null)],
      content: detail('Web design, hosting and SEO', 'We design digital spaces that reach your goals, from the first sketch to the technical optimisation.', body, null, image('hero')) };
  }
  if (path === '/api/pages/en/guides') {
    return { ...base, id: 'guides', kind: 'group', name: 'Guides', path: 'guides', href: '/en/guides', breadcrumbs: [{ name: 'Home', path: '/en' }, { name: 'Guides', path: '/en/guides' }], content: null, listing: '', mode: 'overview', depth: 'first_level', children: [], total: 3,
      items: [card('web-design', 'Web design', 'Layouts that look good and are easy to use on every device.', image('web-design')), card('hosting', 'Managed hosting', 'A fast and secure base, monitored around the clock.', image('hosting')), card('seo', 'SEO', 'Content that search engines understand and visitors find.', null)] };
  }
  if (path === '/api/pages/en/journal/launch-notes') {
    return { ...base, id: 'launch-notes', kind: 'page', name: 'Launch notes', path: 'journal/launch-notes', href: '/en/journal/launch-notes', breadcrumbs: [{ name: 'Home', path: '/en' }, { name: 'Journal', path: '/en/journal' }, { name: 'Launch notes', path: '/en/journal/launch-notes' }], listing: 'blog', items: [], children: [],
      content: { ...detail('Relaunch for a regional bakery', 'Faster pages and online pre-ordering: what we changed and what it brought.', body, '2026-11-04T09:00:00+00:00', image('hero')), kind: 'post' } };
  }
  return undefined;
}

// Isolated screenshot fixture, never part of an application build or a deployed authorization path.
const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.url === '/api/navigation') {
    // An unconfigured synthetic menu keeps the project's defaults around the isolated component examples.
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ initialized: false, items: [] }));
    return;
  }
  if (req.url === '/api/me' && req.headers.cookie?.includes('styleguide-visual=synthetic')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ permissions: ['admin.access'] }));
    return;
  }
  // the server render sends no cookie to the API, so these pages are public fixtures of this isolated server
  const page = contentPage(req.url ?? '');
  if (page !== undefined) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(page));
    return;
  }
  const templates = ['contact-operator', 'contact-confirmation', 'invitation', 'password-reset', 'password-reset-notice', 'password-changed'];
  const locales = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];
  if (req.url === '/api/site') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ defaultLocale: 'en', siteName: 'basic', home: { starter: true, paths: {}, modules: [
          { id: 'website', state: 'on' },
          { id: 'customers', state: 'off' },
          { id: 'comments', state: 'unavailable' },
        ] }, locales, modules: ['contact', 'blog'], contact: { requireAcknowledgement: false }, theme: { seeds: { primary: null, secondary: null, tertiary: null }, fontPreset: null }, legal: { templateNotice: true } }));
    return;
  }
  if (req.headers.cookie?.includes('styleguide-visual=synthetic')) {
    let fixture;
    if (req.url === '/api/admin/mail-previews') fixture = { templates, locales };
    if (req.url === '/api/admin/mail-previews/contact-operator/en') fixture = { subject: 'Synthetic contact request', html: '<html lang="en"><head></head><body><table><tr><td>Synthetic contact request</td></tr></table></body></html>', text: 'Synthetic contact request\n\nThis deterministic fixture tests the preview frame, not Twig delivery.' };
    if (fixture !== undefined) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(fixture));
      return;
    }
  }
  res.writeHead(404);
  res.end();
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (address !== null && typeof address === 'object') {
    process.stdout.write(`http://127.0.0.1:${address.port}`);
  }
});

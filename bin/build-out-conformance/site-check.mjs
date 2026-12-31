// Starts the built public server of the build-out with a stub API and checks the server-rendered pages (conformance, #1146):
//   - the header logo is named after the site, the footer shows the site name and neither shows the starter name "basic" (#1143, #1155);
//   - the contact page carries the build-out's fields and option labels in the visitor's language, and the project component
//     does not decode its address during server-side rendering.
// Usage: node site-check.mjs <build-out frontend directory>
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer as createHttp } from 'node:http';
import { createServer as createNet } from 'node:net';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { siteLocales } from '../../frontend/tools/site-locales.mjs';

const SITE = 'Acme Shop';
// This stand-in names no address of a blog, so the start page has no Blog tile (#2728).
const SETTINGS = { siteName: SITE, modules: ['contact'] };
const siteSource = readFileSync(join(process.argv[2], 'libs/project/site.ts'), 'utf8');
const { locales } = siteLocales(siteSource);
const server = join(process.argv[2], 'dist/public/server/server.mjs');
const api = createHttp((req, res) => {
  if (req.url?.startsWith('/api/site')) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(SETTINGS));
    return;
  }
  res.writeHead(503).end();
});
api.listen(0, '127.0.0.1');
await once(api, 'listening');
const probe = createNet();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const { port } = probe.address();
probe.close();
await once(probe, 'close');
const child = spawn(process.execPath, [server], {
  env: { ...process.env, SSR_PORT: String(port), NG_ALLOWED_HOSTS: 'localhost,127.0.0.1', SSR_API_BASE_URL: `http://127.0.0.1:${api.address().port}` },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const problems = [];
const page = async path => {
  const response = await fetch(`http://localhost:${port}${path}`);

  if (response.status !== 200) problems.push(`${path} answered ${response.status}`);

  return response.text();
};
const section = (html, tag) => new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`).exec(html)?.[0] ?? '';
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

try {
  await new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error('the SSR server did not report listening within 60 s')), 60_000).unref();
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`SSR server exited early with code ${code}`)));
    child.stdout.on('data', chunk => String(chunk).includes('listening') && resolve());
  });

  // Acme keeps the copied v3 start page. Exercise G1 against the generated production build.
  if (process.env.CONFORMANCE_PROFILE === 'acme-shop') {
    const gate = pathToFileURL(join(process.argv[2], 'e2e/gate/home-content.ts'));
    const { expectHomeContent } = await import(gate.href);
    const english = await page('/en');
    if (!english.includes('ng-server-context="ssr"')) throw new Error('Expected SSR at /en');
    const presentation = /^export const STARTER_PRESENTATION = (true|false);/m.exec(siteSource)?.[1];
    if (!presentation || expectHomeContent(english, presentation === 'true', 'v3', SETTINGS) !== 'copied') {
      throw new Error('Expected the copied start page at /en');
    }
  }

  const home = await page('/de');
  const header = section(home, 'header');
  const footer = section(home, 'bx-public-footer');
  // the accessible name of the header logo: the alt of a brand logo image, or the aria-label of the inline SVG
  const names = [
    ...[...header.matchAll(/<img\b[^>]*\bsrc="[^"]*logo[^"]*"[^>]*>/g)].map(match => /\balt="([^"]*)"/.exec(match[0])?.[1]),
    ...[...header.matchAll(/<svg\b[^>]*\brole="img"[^>]*>/g)].map(match => /\baria-label="([^"]*)"/.exec(match[0])?.[1]),
  ];

  if (names.length === 0) problems.push('no header logo (logo image or svg role=img) in /de');
  for (const name of names) if (name !== SITE) problems.push(`the header logo is named "${name}", expected "${SITE}"`);
  if (!text(footer).includes(SITE)) problems.push(`the footer does not show the site name "${SITE}": ${text(footer).slice(0, 160)}`);
  if (/\bbasic\b/i.test(text(footer))) problems.push(`the footer shows "basic": ${text(footer).slice(0, 160)}`);
  if (/\bbasic\b/i.test(text(header))) problems.push(`the header shows "basic": ${text(header).slice(0, 160)}`);

  for (const [lang, expected] of [
    ['de', ['Unternehmen', 'Projektart', 'Neubau', 'Angebot', 'Direkter Kontakt']],
    ['nl', ['Bedrijf', 'Soort project', 'Nieuwbouw', 'Offerte', 'Direct contact']],
  ]) {
    if (!locales.includes(lang)) continue;
    const contact = text(await page(`/${lang}/contact`));

    for (const word of expected) if (!contact.includes(word)) problems.push(`/${lang}/contact lacks the project text "${word}"`);
  }

  const raw = await page('/de/contact');

  if (raw.includes('info@acme.example')) problems.push('the encoded address was decoded during server-side rendering');
} catch (error) {
  problems.push(String(error));
} finally {
  child.kill();
  api.close();
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`FAIL ${problem}`);
  process.exit(1);
}
console.log(`site check ok: logo and footer named "${SITE}", contact page texts in offered languages, address not decoded by the server`);

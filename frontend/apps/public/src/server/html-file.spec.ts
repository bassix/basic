import { isHtmlFile } from './html-file';

describe('isHtmlFile', () => {
  it.each([
    '/index.csr.html',
    '/index.HTML',
    '/a/b.htm',
    '/index.csr%2Ehtml',
    '/index.csr.htm%6C',
    '/index.csr%252Ehtml',
    '/index.csr%25252Ehtml',
    '/index%2ecsr%2eHtMl',
    '/bad%E0%A4%A.html%',
  ])('refuses %s as a static file', path => {
    expect(isHtmlFile(path)).toBe(true);
  });

  it.each([
    '/main-ABCD1234.js',
    '/fonts/jost/Jost.woff2',
    '/en/html',
    '/en/page.html.js',
    '/a%20b.png',
  ])('leaves %s to the static handler', path => {
    expect(isHtmlFile(path)).toBe(false);
  });
});

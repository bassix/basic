import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ManagedPagesApi, SiteApi } from '@basic/api';
import { CommentsApi } from '@basic/contexts/comments/api';
import { NewsletterOffer } from '@basic/contexts/newsletter';
import texts from '@basic/i18n/en/core.json';
import { provideTransloco, TranslocoService } from '@jsverse/transloco';
import { of, Subject } from 'rxjs';

import { StarterTopicPage } from './starter-topic-page';

function sampleArticles() {
  const article = {
    title: 'Modules',
    description: 'Read this.',
    sections: [{ heading: 'Here', paragraphs: ['<img src=x>'], items: ['One'], moduleList: true }],
  };
  return {
    factory: article,
    foundation: article,
    modules: article,
    project: article,
    outlook: article,
  };
}

it('renders the module projection on the server without looking up posts or threads', async () => {
  const runtime = globalThis as typeof globalThis & { ngServerMode?: boolean };
  const previous = runtime.ngServerMode;
  const resolve = jest.fn(() => of({ kind: 'listing', listing: 'blog', items: [] }));
  const list = jest.fn();
  try {
    runtime.ngServerMode = true;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ManagedPagesApi, useValue: { resolve } },
        { provide: CommentsApi, useValue: { list } },
        { provide: SiteApi, useValue: { get: () => of({}) } },
        provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
      ],
    });
    TestBed.inject(TranslocoService).setTranslation(texts, 'en');
    const fixture = TestBed.createComponent(StarterTopicPage);
    fixture.componentRef.setInput('example', {
      id: 'modules',
      articles: sampleArticles(),
      home: {
        modules: [
          { id: 'blog', state: 'on' },
          { id: 'comments', state: 'on' },
        ],
      },
    });
    fixture.detectChanges();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.modules')?.textContent).toContain(texts.topics.names.blog);
    expect(root.querySelector('ul:not(.modules)')?.textContent).toContain('One');
    expect(resolve).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  } finally {
    runtime.ngServerMode = previous;
  }
});

it('focuses the article, retries an empty list and keeps the supplied order including new entries', async () => {
  const response = new Subject<unknown>();
  const refresh = jest.fn(() => response);
  const articles = sampleArticles();
  const view = { id: 'modules', articles, home: { modules: [] } };
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([
        { path: '', component: StarterTopicPage, data: { page: { status: 404 } } },
        { path: 'en/about/modules', component: StarterTopicPage, data: { page: { view } } },
      ]),
      {
        provide: ManagedPagesApi,
        useValue: {
          resolve: () =>
            of({
              kind: 'listing',
              listing: 'blog',
              contentModel: 'v4',
              href: '/en/blog',
              items: [
                { pageId: 'closed', path: '/en/blog/closed' },
                { pageId: 'open', path: '/en/blog/read' },
              ],
            }),
        },
      },
      { provide: CommentsApi, useValue: { list: (id: string) => of({ state: id, count: 0 }) } },
      { provide: NewsletterOffer, useValue: { available: () => false } },
      { provide: SiteApi, useValue: { get: () => of({}), refresh } },
      provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
    ],
  });
  const catalogue = TestBed.inject(TranslocoService);
  catalogue.setTranslation(
    { ...texts, topics: { ...texts.topics, names: { ...texts.topics.names, extra: 'Extra' } } },
    'en',
  );
  const harness = await RouterTestingHarness.create('/');
  await harness.navigateByUrl('/en/about/modules');
  const root = harness.routeNativeElement;
  if (!root) throw new Error('Article missing');
  expect(root.querySelector('h1:focus')?.textContent).toBe('Modules');
  expect(root.querySelector('section img')).toBeNull();
  expect(root.querySelector('[role="status"]')?.textContent).toContain(texts.topics.error);
  const button = root.querySelector<HTMLButtonElement>('section button');
  button?.click();
  button?.click();
  harness.detectChanges();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(button?.disabled).toBe(true);
  response.next({
    home: {
      modules: [
        { id: 'extra', state: 'off' },
        { id: 'local-reports', state: 'on' },
        { id: 'website', state: 'on' },
        { id: 'customers', state: 'unavailable', prerequisite: 'extra' },
        { id: 'newsletter', state: 'on' },
        { id: 'blog', state: 'on' },
        { id: 'comments', state: 'on' },
      ],
    },
  });
  await harness.fixture.whenStable();
  harness.detectChanges();
  expect(Array.from(root.querySelectorAll('strong'), node => node.textContent)).toEqual([
    'Extra',
    'Local reports',
    'Website',
    'Customers',
    'Newsletter',
    'Blog',
    'Comments',
  ]);
  expect(root.textContent).not.toContain('topics.');
  expect(root.querySelector('[data-module="comments"] a')?.getAttribute('href')).toBe(
    '/en/blog/read',
  );
  expect(root.querySelector('[data-module="newsletter"] a')).toBeNull();
  expect(root.querySelector('[data-module="newsletter"]')?.textContent).toContain(
    texts.topics.fallback.newsletter,
  );
  expect(root.querySelector('[data-module="customers"]')?.textContent).toContain('switch on Extra');
  expect(root.querySelector('[data-module="website"] a')?.getAttribute('href')).toBe('/en');
  expect(root.querySelector('[role="status"]')?.textContent).toContain(texts.topics.ready);
});

it('shows the picture of the topic below the text it belongs to', () => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ManagedPagesApi, useValue: {} },
      { provide: CommentsApi, useValue: {} },
      { provide: SiteApi, useValue: {} },
      provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
    ],
  });
  TestBed.inject(TranslocoService).setTranslation(texts, 'en');
  const keys = 'starter first second third own create grow update keep'.split(' ');
  const labels = Object.fromEntries(keys.map(key => [key, `label ${key}`]));
  const picture = { alt: 'Two paths.', caption: 'You decide.', labels };
  const project = {
    ...{ title: 'Project', description: 'Read this.' },
    sections: [
      { heading: 'Begin', paragraphs: ['One.'] },
      { heading: 'Create', paragraphs: ['Two.'], picture },
    ],
  };
  const fixture = TestBed.createComponent(StarterTopicPage);
  fixture.componentRef.setInput('example', {
    id: 'project',
    articles: { ...sampleArticles(), project },
  });
  fixture.detectChanges();
  const diagram = (fixture.nativeElement as HTMLElement).querySelector('bx-starter-diagram');

  expect(diagram?.previousElementSibling?.textContent).toBe('Two.');
  expect(diagram?.querySelector('.diagram')?.getAttribute('data-name')).toBe('project');
  expect(diagram?.querySelector('figcaption')?.textContent).toBe('You decide.');
  expect(diagram?.querySelector('details li')?.textContent).toBe('Two paths.');
});

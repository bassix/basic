import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MediaApi, type MediaFileRef } from '@basic/api';
import { type Observable, of } from 'rxjs';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { FileLink } from './file-link';

const REF: MediaFileRef = {
  key: 'catalogue',
  url: '/media/a/d1-x/document.pdf',
  title: 'Catalogue <b>2026</b>',
  mime: 'application/pdf',
  bytes: 2_411_724,
};

@Component({
  imports: [FileLink],
  template: `@if (label()) {
    <bx-file-link [key]="key()">{{ label() }}</bx-file-link>
  } @else {
    <bx-file-link [key]="key()" />
  }`,
})
class Host {
  public readonly key = signal('catalogue');
  public readonly label = signal('');
}

async function render(
  lookup: (key: string, locale: string) => Observable<MediaFileRef | null>,
): Promise<{ fixture: ComponentFixture<Host>; root: HTMLElement; host: Host }> {
  TestBed.configureTestingModule({
    providers: [provideCoreTexts(), { provide: MediaApi, useValue: { fileByKey: lookup } }],
  });
  await useLanguage('de');
  const fixture = TestBed.createComponent(Host);

  await settle(fixture);

  return { fixture, root: fixture.nativeElement as HTMLElement, host: fixture.componentInstance };
}

describe('FileLink', () => {
  it('links the released document as a download with its title, type and size in the language', async () => {
    let asked = '';
    const { root } = await render((key, locale) => {
      asked = `${key}:${locale}`;

      return of(REF);
    });
    const link = find<HTMLAnchorElement>(root, 'a');

    expect(asked).toBe('catalogue:de');
    expect(link.getAttribute('href')).toBe('/media/a/d1-x/document.pdf');
    expect(link.hasAttribute('download')).toBe(true);
    expect(link.textContent).toContain('Catalogue <b>2026</b>');
    expect(link.querySelector('b')).toBeNull();
    expect(find(root, '.meta').textContent).toBe('PDF, 2,3 MB');
  });

  it('shows the text of the page instead of the title', async () => {
    const { fixture, root, host } = await render(() => of(REF));

    host.label.set('Download catalogue');
    await settle(fixture);

    expect(find(root, '.text').textContent).toBe('Download catalogue');
  });

  it.each([
    ['an unknown key', null],
    [
      'a declared key without a released document',
      { key: 'catalogue', url: '', title: '', mime: '', bytes: 0 },
    ],
  ])('renders nothing for %s', async (_name, answer) => {
    const { root } = await render(() => of(answer));

    expect(root.querySelector('a')).toBeNull();
    expect(root.textContent?.trim()).toBe('');
  });
});

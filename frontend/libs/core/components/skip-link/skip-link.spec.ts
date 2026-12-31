import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';

import { find } from '../../testing/dom';
import { replay } from '../../testing/replay';

import { SkipLink } from './skip-link';

@Component({
  imports: [SkipLink],
  template: `<bx-skip-link [target]="target" />
    <header><a href="/en">Home</a></header>
    <main id="main"><p>Content</p></main>
    <section id="other"></section>`,
})
class Host {
  public target = 'main';
}

function render(target = 'main'): { root: HTMLElement; link: HTMLAnchorElement } {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: '**', children: [] }]),
      provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
    ],
  });
  const fixture = TestBed.createComponent(Host);

  fixture.componentInstance.target = target;
  fixture.detectChanges();

  const root = fixture.nativeElement as HTMLElement;

  document.body.append(root);

  return { root, link: find<HTMLAnchorElement>(root, 'a.skip-link') };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('SkipLink', () => {
  it('focuses main on a replayed click', () => {
    const { root, link } = render();
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    click.preventDefault();
    replay(link, click);
    expect(document.activeElement).toBe(find(root, 'main'));
  });

  it('is a link to the main area with a translated text, before everything else in the page', () => {
    const { root, link } = render();

    // not a bare fragment: that would resolve against <base href="/"> and open the start page without JavaScript
    expect(link.getAttribute('href')).toBe('/#main');
    expect(link.textContent.trim()).toBe('nav.skipToContent');
    expect(root.querySelector('a, button, input')).toBe(link);
    expect(link.tabIndex).toBe(0);
  });

  it('moves focus to the main area on click, makes it focusable and does not follow the fragment', () => {
    const { root, link } = render();
    const main = find(root, 'main');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });

    link.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(main);
    expect(main.getAttribute('tabindex')).toBe('-1');
  });

  it('keeps a tabindex the target already has', () => {
    const { root, link } = render();
    const main = find(root, 'main');

    main.setAttribute('tabindex', '0');
    link.click();

    expect(main.getAttribute('tabindex')).toBe('0');
  });

  it('points at the current page, with query string, and follows navigation', async () => {
    const { link } = render();
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/en/styleguide?x=1#section');
    TestBed.tick();

    expect(link.getAttribute('href')).toBe('/en/styleguide?x=1#main');
  });

  it('can point to another element', () => {
    const { root, link } = render('other');

    expect(link.getAttribute('href')).toBe('/#other');

    link.click();

    expect(document.activeElement).toBe(find(root, '#other'));
  });

  it('leaves the click to the browser when the target does not exist', () => {
    const { link } = render('missing');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });

    link.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(false);
  });
});

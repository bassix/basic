import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { find } from '../../testing/dom';

import { Tile } from './tile';
import { TileGrid } from './tile-grid';

@Component({
  imports: [Tile, TileGrid],
  template: `<bx-tile-grid>
    <bx-tile icon="info" heading="News" href="/en/news" linkLabel="Read more"
      >Latest posts</bx-tile
    >
    <bx-tile icon="inbox" heading="Contact" [level]="2">Write to us</bx-tile>
    <bx-tile icon="check_circle" heading="Admin">Manage</bx-tile>
  </bx-tile-grid>`,
})
class Host {}

@Component({
  imports: [Tile],
  template: `<bx-tile icon="send" heading="Other" href="/elsewhere?lang=de" linkLabel="Open" external
    >Elsewhere</bx-tile
  >`,
})
class ExternalHost {}

@Component({
  imports: [Tile],
  template: `<bx-tile icon="info" heading="Whole" href="/en/whole">A</bx-tile>
    <bx-tile icon="check_circle" heading="Plain">C</bx-tile>
    <bx-tile icon="send" heading="Out" href="/out" linkLabel="Visit out" external
      >B</bx-tile
    >`,
})
class TileModeHost {}

@Component({
  imports: [Tile, TileGrid],
  template: `<bx-tile-grid>
    @for (tile of tiles(); track tile) {
      <bx-tile icon="info" [heading]="tile">Text</bx-tile>
    }
  </bx-tile-grid>`,
})
class CountHost {
  public readonly tiles = signal(['One', 'Two']);
}

describe('TileGrid and Tile', () => {
  async function render(): Promise<HTMLElement> {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(Host);

    await fixture.whenStable();

    return fixture.nativeElement as HTMLElement;
  }

  it('is a list of tiles', async () => {
    const root = await render();

    expect(find(root, '.tiles').getAttribute('role')).toBe('list');
    expect(Array.from(root.querySelectorAll('bx-tile')).map(t => t.getAttribute('role'))).toEqual([
      'listitem',
      'listitem',
      'listitem',
    ]);
  });

  it('shares the row between two tiles and keeps three columns for any other number', async () => {
    const fixture = TestBed.createComponent(CountHost);
    const pair = (): boolean =>
      find(fixture.nativeElement as HTMLElement, '.tiles').classList.contains('pair');

    await fixture.whenStable();
    expect(pair()).toBe(true);

    for (const tiles of [['One'], ['One', 'Two', 'Three'], ['One', 'Two', 'Three', 'Four']]) {
      fixture.componentInstance.tiles.set(tiles);
      await fixture.whenStable();
      expect(pair()).toBe(false);
    }
  });

  it('keeps the address of an external link as it is: a router link would encode the query', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(ExternalHost);

    await fixture.whenStable();
    const link = find<HTMLAnchorElement>(fixture.nativeElement as HTMLElement, 'a.link');

    expect(link.getAttribute('href')).toBe('/elsewhere?lang=de');
    expect(link.textContent.trim()).toBe('Open');
    expect(link.querySelector('bx-icon')).not.toBeNull();
  });

  it('shows icon, heading and text of a tile, the heading at the level given', async () => {
    const root = await render();
    const [news, contact] = Array.from(root.querySelectorAll('bx-tile'));

    expect(news?.querySelector('bx-icon.icon svg')).not.toBeNull();
    expect(find(news as HTMLElement, '.heading').textContent).toBe('News');
    expect(find(news as HTMLElement, '.heading').getAttribute('aria-level')).toBe('3');
    expect(find(news as HTMLElement, '.text').textContent).toBe('Latest posts');
    expect(find(contact as HTMLElement, '.heading').getAttribute('aria-level')).toBe('2');
  });

  it('links only the tile that has an address', async () => {
    const root = await render();
    const links = Array.from(root.querySelectorAll('bx-tile a.link'));

    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('/en/news');
    expect(links[0]?.textContent.trim()).toBe('Read more');
  });

  it('makes the whole tile one link named by the heading or the link label', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(TileModeHost);

    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const [whole, plain, out] = Array.from(root.querySelectorAll('bx-tile'));

    expect(whole?.querySelectorAll('a')).toHaveLength(1);
    expect(find(whole as HTMLElement, 'a').getAttribute('href')).toBe('/en/whole');
    expect(find(whole as HTMLElement, 'a').getAttribute('aria-label')).toBe('Whole');
    expect(plain?.querySelectorAll('a')).toHaveLength(0);
    expect(out?.querySelectorAll('a')).toHaveLength(1);
    expect(find(out as HTMLElement, 'a').getAttribute('href')).toBe('/out');
    expect(find(out as HTMLElement, 'a').getAttribute('aria-label')).toBe('Visit out');
  });
});

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';

import { find, frame } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { STYLEGUIDE_SCOPE } from '../styleguide-texts';

import { StyleguideLibrary, libraryEntries } from './styleguide-library';

@Component({
  imports: [StyleguideLibrary],
  providers: [provideTranslocoScope(STYLEGUIDE_SCOPE)],
  template: '<bx-styleguide-library />',
})
class Host {}

async function render(): Promise<HTMLElement> {
  TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
  await useLanguage('en');
  const fixture = TestBed.createComponent(Host);

  for (let round = 0; round < 2; round++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await frame();
    fixture.detectChanges();
  }

  return fixture.nativeElement as HTMLElement;
}

describe('libraryEntries', () => {
  it('orders the rows by component group, then the other pages, and names where each is used', () => {
    const entries = libraryEntries([
      { name: 'switch', group: 'forms', website: false, admin: true },
      { name: 'spy', group: null, website: true, admin: false },
      { name: 'button', group: 'actions', website: true, admin: true },
      { name: 'alert', group: 'feedback', website: false, admin: false },
      { name: 'icon', group: 'basics', website: true, admin: true },
    ]);

    expect(entries.map(({ name, path, usedIn }) => [name, path, usedIn])).toEqual([
      ['button', ['components', 'actions'], 'both'],
      ['alert', ['components', 'feedback'], 'none'],
      ['switch', ['forms'], 'admin'],
      ['icon', ['basics'], 'both'],
      ['spy', null, 'website'],
    ]);
  });
});

describe('StyleguideLibrary', () => {
  it('lists every component folder of libs/core/components once', async () => {
    const root = await render();
    const names = Array.from(
      root.querySelectorAll('[data-testid="component-library"] tbody th code'),
      cell => cell.textContent,
    );
    const folders = readdirSync(join(__dirname, '../../../components'), { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name);

    expect([...names].sort()).toEqual(folders.sort());
  });

  it('links a form control to the Forms page and names the applications that use it', async () => {
    const root = await render();
    const row = Array.from(
      root.querySelectorAll('[data-testid="component-library"] tbody tr'),
    ).find(item => item.querySelector('code')?.textContent === 'input');

    if (row === undefined) {
      throw new Error('no row of the component input');
    }

    const cells = Array.from(row.querySelectorAll('td'), cell => cell.textContent?.trim());

    expect([find(row, 'a').getAttribute('href'), cells]).toEqual([
      '/en/styleguide/forms',
      ['Forms', 'Website and Admin'],
    ]);
  });
});

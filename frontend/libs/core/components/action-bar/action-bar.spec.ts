import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../testing/texts';
import { Button } from '../button/button';
import { FormFieldWrapper } from '../form-field/form-field';
import { SearchField } from '../search-field/search-field';

import { ActionBar } from './action-bar';

@Component({
  imports: [ActionBar],
  template: `<bx-action-bar>
    <input id="search" />
    <p bar-status>3 matches</p>
    <div bar-actions><button id="create" type="button">New</button></div>
  </bx-action-bar>`,
})
class Host {}

@Component({
  imports: [ActionBar],
  template: '<bx-action-bar><input id="search" /></bx-action-bar>',
})
class SearchOnly {}

@Component({
  imports: [ActionBar, Button, FormFieldWrapper, SearchField],
  template: `<bx-action-bar>
    <form (submit)="search.submit($event)">
      <bx-form-field label="Search" error="Use at most 120 characters.">
        <bx-search-field #search [embedded]="true" label="Search" (submitted)="submissions.push($event)" value="query" />
      </bx-form-field>
      <bx-button type="submit">Search</bx-button>
    </form>
    @if (showStatus()) { <p bar-status role="status">3 matches</p> }
    <bx-button bar-actions>Refresh</bx-button>
  </bx-action-bar>`,
})
class EmbeddedForm {
  public readonly showStatus = signal(false);
  public submissions: string[] = [];
}

describe('ActionBar', () => {
  it('keeps grouped controls wrapping at gap-3 and stacked creation at its natural width on the start edge', () => {
    const styles = readFileSync(join(__dirname, 'action-bar.scss'), 'utf8');
    const shared =
      /:host\(\.grouped\),\s*:host\(\.stacked\)\s*\{([\s\S]*?)\n}/.exec(styles)?.[1] ?? '';
    const filters = /\.filters\s*\{\s*@apply ([^;]+);/.exec(shared)?.[1]?.split(/\s+/);
    expect(shared).toMatch(/^\s*@apply gap-3;/);
    expect(filters).toEqual(
      expect.arrayContaining(['flex', 'flex-none', 'flex-wrap', 'max-w-full']),
    );
    expect(shared).not.toMatch(/ml-auto|justify-between|flex-1/);
    expect(styles).toMatch(/:host\(\.stacked\)\s*\{\s*@apply flex-col items-start;/);
    expect(styles).toMatch(/\.summary\s*\{\s*@apply [^;]*w-full[^;]*basis-full/);
  });

  it('puts the filters, the status and the actions into their places', () => {
    const fixture = TestBed.createComponent(Host);

    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(find(root, '.filters #search').id).toBe('search');
    expect(find(root, '.status p').textContent).toBe('3 matches');
    expect(find(root, '.actions #create').textContent).toBe('New');
  });

  it('leaves the status and the actions area empty when nothing is projected there', () => {
    const fixture = TestBed.createComponent(SearchOnly);

    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(find(root, '.status').childElementCount).toBe(0);
    expect(find(root, '.actions').childElementCount).toBe(0);
  });

  it('preserves an embedded form, direct actions, conditional status and associated supporting errors', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage();
    const fixture = TestBed.createComponent(EmbeddedForm);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('form')).toHaveLength(1);
    expect(find(root, '.filters form')).toBe(find(root, 'form'));
    expect(find(root, '.actions bx-button').textContent).toContain('Refresh');
    const search = find(root, 'input');
    const error = find(root, '.error');
    expect(search.getAttribute('aria-describedby')?.split(' ')).toContain(error.id);
    expect(error.textContent).toContain('Use at most 120 characters.');
    expect(error.closest('[inert], [aria-hidden="true"]')).toBeNull();
    find<HTMLButtonElement>(root, 'button[type="submit"]').click();
    expect(fixture.componentInstance.submissions).toEqual(['query']);
    fixture.componentInstance.showStatus.set(true);
    fixture.detectChanges();
    expect(find(root, '.status [role="status"]').textContent).toBe('3 matches');
  });
});

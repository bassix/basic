import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MediaAdminApi } from '@basic/api';
import { FAKE_ADMIN } from '@basic/api/fake';
import { of } from 'rxjs';

import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { MediaFolders } from './media-folders';
import { MediaNavigator } from './media-navigator';

const api = { folders: jest.fn(), folder: jest.fn() };
let fixture: ComponentFixture<MediaNavigator>;
let host: HTMLElement;

beforeEach(async () => {
  api.folders.mockReturnValue(of({ items: [], total: 0, page: 1, pages: 0 }));
  TestBed.configureTestingModule({
    imports: [MediaNavigator],
    providers: [provideCoreTexts(), { provide: MediaAdminApi, useValue: api }],
  });
  await useLanguage();
  fixture = TestBed.createComponent(MediaNavigator);
  fixture.componentRef.setInput('permissions', FAKE_ADMIN.permissions);
  host = fixture.nativeElement as HTMLElement;
  await settle(fixture);
});

describe('media navigator', () => {
  it('toggles the folder list and keeps aria-expanded and aria-controls in step', async () => {
    const toggle = host.querySelector<HTMLButtonElement>('.navigator-toggle');
    const content = host.querySelector<HTMLElement>('.navigator-content');
    if (!toggle || !content) throw new Error('Missing navigator controls');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe(content.id);
    expect(content.classList.contains('expanded')).toBe(false);
    toggle.click();
    await settle(fixture);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(content.classList.contains('expanded')).toBe(true);
  });

  it('emits the requested folder and the all-media request', async () => {
    const folders: (string | null)[] = [];
    let all = 0;
    fixture.componentInstance.navigate.subscribe(id => folders.push(id));
    fixture.componentInstance.allRequested.subscribe(() => all++);
    fixture.debugElement.query(By.css('bx-media-folders')).triggerEventHandler('requested', 'f1');
    host.querySelector<HTMLElement>('.all-media button, button.all-media')?.click();
    await settle(fixture);
    expect(folders).toEqual(['f1']);
    expect(all).toBe(1);
  });
});

it('forwards current-folder actions to the retained folder dialog owner', () => {
  const folders = fixture.debugElement.query(By.directive(MediaFolders))
    .componentInstance as MediaFolders;
  const action = jest.spyOn(folders, 'folderAction');
  fixture.componentInstance.folderAction('rename');
  expect(action).toHaveBeenCalledWith('rename', undefined);
  fixture.componentInstance.folderAction('delete', 'other');
  expect(action).toHaveBeenLastCalledWith('delete', 'other');
});

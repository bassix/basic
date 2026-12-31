import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ModuleState } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminCommentsApi } from '@basic/contexts/comments/api';
import { TranslocoService } from '@jsverse/transloco';
import { of } from 'rxjs';

import admin from '../../../../i18n/en/admin.json';
import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { PostCommentSettings } from './post-comment-settings';

it('emits a draft change without a write and links the retained count to the filtered list', async () => {
  const list = jest.fn(() =>
    of({ counts: { pending: 2, approved: 18, spam: 1, trash: 1, all: 20 } }),
  );
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: AdminCommentsApi, useValue: { list } },
      { provide: AdminSession, useValue: { can: () => true } },
    ],
  });
  TestBed.inject(ModuleState).adopt(['comments']);
  await useLanguage();
  TestBed.inject(TranslocoService).setTranslation({ admin }, 'en', { merge: true });
  const fixture = TestBed.createComponent(PostCommentSettings);
  fixture.componentRef.setInput('post', 'post-one');
  const changed = jest.fn();
  fixture.componentInstance.open.subscribe(changed);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  expect(list).toHaveBeenCalledWith({ post: 'post-one', view: 'all', pageSize: 1 });
  expect(root.querySelector('a')?.textContent).toContain('22 comments');
  expect(root.querySelector('a')?.getAttribute('href')).toContain('post=post-one');
  root.querySelector<HTMLInputElement>('input')?.click();
  await settle(fixture);
  expect(changed).toHaveBeenCalledWith(false);
  TestBed.inject(ModuleState).adopt([]);
  await settle(fixture);
  expect(root.querySelector('section')).toBeNull();
});

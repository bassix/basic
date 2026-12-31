import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CommentsApi } from '@basic/contexts/comments/api';
import { of } from 'rxjs';

import { find } from '../../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';
import { CommentDraft } from '../comment-draft';

import { GuestCommentForm } from './guest-comment-form';

describe('GuestCommentForm', () => {
  it.each(['Account name', '李'.repeat(100), null])(
    'shows the customer form with stored name %s and no e-mail',
    async name => {
      TestBed.configureTestingModule({
        providers: [
          provideCoreTexts(),
          provideRouter([]),
          CommentDraft,
          {
            provide: CommentsApi,
            useValue: { token: () => of({ ts0: 123, ts: 123, nonce: 'n', sig: 's' }) },
          },
        ],
      });
      await useLanguage();
      const fixture = TestBed.createComponent(GuestCommentForm);
      fixture.componentRef.setInput('post', 'post');
      fixture.componentRef.setInput('ready', true);
      fixture.componentRef.setInput('customer', true);
      fixture.componentRef.setInput('customerName', name);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('input[name="email"]')).toBeNull();
      expect(root.querySelector('input[name="name"]') !== null).toBe(name === null);
      if (name !== null) {
        expect(root.textContent).toContain(`Commenting as ${name}`);
        expect(find<HTMLAnchorElement>(root, 'a[href="/en/account/profile"]').textContent).toBe(
          'Change name',
        );
      }
      expect(root.textContent).not.toContain('Have an account?');
    },
  );

  it('starts another empty comment with focus on its first field and keeps localized privacy and sign-in addresses', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([]),
        CommentDraft,
        {
          provide: CommentsApi,
          useValue: { token: () => of({ ts0: 123, ts: 123, nonce: 'n', sig: 's' }) },
        },
      ],
    });
    await useLanguage('de');
    const fixture = TestBed.createComponent(GuestCommentForm);
    fixture.componentRef.setInput('post', 'post');
    fixture.componentRef.setInput('ready', true);
    fixture.componentRef.setInput('customers', true);
    const draft = TestBed.inject(CommentDraft);
    draft.outcome.set('done');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    find<HTMLButtonElement>(root, 'button').click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const name = find<HTMLInputElement>(root, 'input[name="name"]');
    expect(name.value).toBe('');
    expect(name.ownerDocument.activeElement).toBe(name);
    expect(find<HTMLAnchorElement>(root, 'a[href="/de/datenschutz"]').textContent).toBe(
      'Datenschutzerklärung',
    );
    expect(find<HTMLAnchorElement>(root, 'a[href="/de/login"]').textContent).toBe('Anmelden');
  });
});

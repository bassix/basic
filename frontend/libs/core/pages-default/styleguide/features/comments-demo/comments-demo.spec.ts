import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { CommentsDemo } from './comments-demo';

describe('CommentsDemo', () => {
  it.each(['closed', 'beyond'])('documents the %s state with its next step', async variant => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts(), provideRouter([])] });
    await useLanguage();
    const fixture = TestBed.createComponent(CommentsDemo);
    fixture.componentRef.setInput('variant', variant);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    if (variant === 'closed') {
      expect(root.querySelectorAll('bx-comment')).toHaveLength(2);
      expect(root.textContent).toContain('Comments on this post are closed.');
      expect(root.querySelector('form')).toBeNull();
    } else {
      expect(root.textContent).toContain('There are no comments on this page.');
      expect(root.querySelector('a[href*="comments=1"]')?.textContent).toContain(
        'Back to the first page',
      );
    }
  });
});

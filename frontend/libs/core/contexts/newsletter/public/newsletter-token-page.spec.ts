import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { ApiError } from '@basic/api';
import { PAGE_FRAME_OPTIONS, type PageHeadOptions } from '@basic/components';
import { NewsletterApi } from '@basic/contexts/newsletter/api';
import { type Observable, of, throwError } from 'rxjs';

import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';

import { NewsletterTokenPage } from './newsletter-token-page';

class ApiStub {
  public readonly calls: string[] = [];
  public answer: ApiError | null = null;

  public confirm(token: string): Observable<void> {
    this.calls.push('confirm ' + token);

    return this.answer === null ? of(undefined) : throwError(() => this.answer);
  }

  public unsubscribe(token: string): Observable<void> {
    this.calls.push('unsubscribe ' + token);

    return of(undefined);
  }
}

async function render(
  kind: 'confirm' | 'unsubscribe',
  answer: ApiError | null = null,
  head: PageHeadOptions = {},
): Promise<{ api: ApiStub; root: HTMLElement; press: () => Promise<void> }> {
  const api = new ApiStub();

  api.answer = answer;
  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: PAGE_FRAME_OPTIONS, useValue: { head } },
      { provide: NewsletterApi, useValue: api },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { data: { kind }, paramMap: convertToParamMap({ token: 'tok-1' }) } },
      },
    ],
  });
  await useLanguage();
  const fixture = TestBed.createComponent(NewsletterTokenPage);
  const root = fixture.nativeElement as HTMLElement;

  await settle(fixture);

  return {
    api,
    root,
    press: async () => {
      find(root, 'button').click();
      await settle(fixture);
    },
  };
}

describe('NewsletterTokenPage', () => {
  it.each(['confirm', 'unsubscribe'] as const)(
    'opening the %s page sends nothing; only the button does',
    async kind => {
      const r = await render(kind);

      expect(r.api.calls).toEqual([]);
      await r.press();
      expect(r.api.calls).toEqual([`${kind} tok-1`]);
      expect(find(r.root, 'button, [role="status"]').textContent).not.toBe('');
      expect(r.root.querySelector('button')).toBeNull();
    },
  );

  it.each(['confirm', 'unsubscribe'] as const)(
    'uses the project head tone and alignment on the %s page',
    async kind => {
      const { root } = await render(kind, null, { tone: 'dark', align: 'content' });

      expect(find(root, 'bx-page-head').getAttribute('data-tone')).toBe('dark');
      expect(find(root, 'bx-page-head').getAttribute('data-align')).toBe('content');
    },
  );

  it('shows one notice for a link that is dead and keeps no button', async () => {
    const r = await render('confirm', new ApiError(410, { code: 'link_invalid' }));

    await r.press();

    expect(find(r.root, '[role="status"]').textContent).toContain('no longer valid');
    expect(r.root.querySelector('button')).toBeNull();
  });

  it('keeps the button after a failure that is not a dead link, so the visitor can try again', async () => {
    const r = await render('confirm', new ApiError(0));

    await r.press();

    expect(find(r.root, '[role="status"]').textContent).toContain('Something went wrong');
    expect(r.root.querySelector('button')).not.toBeNull();
  });
});

import { TestBed } from '@angular/core/testing';
import { PageLoader, StaleBuild } from '@basic/features/stale-build';

import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { LoadFailure } from './load-failure';

describe('LoadFailure', () => {
  it('opens the failed target when Reload page is clicked', async () => {
    const loader = { open: jest.fn<void, [string]>() };

    TestBed.configureTestingModule({
      providers: [provideCoreTexts(), { provide: PageLoader, useValue: loader }],
    });
    await useLanguage();
    TestBed.inject(StaleBuild).markFailed('/admin/users?page=2');

    const fixture = TestBed.createComponent(LoadFailure);
    fixture.componentRef.setInput('inline', true);
    fixture.detectChanges();

    const button = (fixture.nativeElement as HTMLElement).querySelector('button');
    expect(button?.textContent).toBe('Reload page');
    button?.click();

    expect(loader.open).toHaveBeenCalledTimes(1);
    expect(loader.open).toHaveBeenCalledWith('/admin/users?page=2');
  });
});

import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { StaleBuild } from '@basic/features/stale-build';

import { provideCoreTexts, useLanguage } from '../../../../libs/core/testing/texts';

import { App } from './app';

describe('Public root', () => {
  it('shows the inline load-failure notice in a landmark when stale build fails', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideCoreTexts()],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(App);
    const root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    expect(root.querySelector('bx-load-failure')).toBeNull();
    TestBed.inject(StaleBuild).markFailed();
    fixture.detectChanges();
    const region = root.querySelector('section[role="region"]');
    expect(region).not.toBeNull();
    expect(region?.getAttribute('aria-label')).toContain('could not load');
    const alert = region?.querySelector('bx-load-failure [role="alert"]');
    expect(alert?.textContent).toContain('could not load');
    expect(region?.querySelector('bx-load-failure button')?.textContent).toBe('Reload page');
    expect(root.querySelector('router-outlet')).not.toBeNull();
  });
});

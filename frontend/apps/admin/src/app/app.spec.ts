import { DeferBlockBehavior, DeferBlockState, TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { OriginRefusal, SiteApi } from '@basic/api';
import { StaleBuild } from '@basic/features/stale-build';
import { of } from 'rxjs';

import { provideCoreTexts, useLanguage } from '../../../../libs/core/testing/texts';

import { App } from './app';

describe('Admin root', () => {
  it('offers a translated reload action if the notice cannot load', async () => {
    TestBed.configureTestingModule({
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        provideRouter([]),
        provideCoreTexts(),
        { provide: SiteApi, useValue: { get: () => of({}) } },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    TestBed.inject(OriginRefusal).record();
    const title = TestBed.inject(Title);
    const original = title.getTitle();
    const [notice] = await fixture.getDeferBlocks();
    await notice?.render(DeferBlockState.Error);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('could not load');
    expect(root.querySelector('button')?.textContent).toBe('Reload page');
    expect(root.querySelector('h1')).toBeNull();
    expect(root.querySelector('main')).toBeNull();
    expect(title.getTitle()).toBe(original);
    expect(root.querySelector('router-outlet')).not.toBeNull();
  });

  it('shows the shared notice after an origin refusal', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCoreTexts(),
        { provide: SiteApi, useValue: { get: () => of({}) } },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(App);
    const root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    expect(root.querySelector('bx-origin-refusal-notice')).toBeNull();
    TestBed.inject(OriginRefusal).record();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.querySelector('bx-origin-refusal-notice [role="alert"]')).not.toBeNull();
  });

  it('shows the inline load-failure notice when a stale build failed to reload', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideCoreTexts(),
        { provide: SiteApi, useValue: { get: () => of({}) } },
      ],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(App);
    const root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    expect(root.querySelector('bx-load-failure')).toBeNull();
    TestBed.inject(StaleBuild).markFailed();
    fixture.detectChanges();
    const alert = root.querySelector('bx-load-failure [role="alert"]');
    expect(alert?.textContent).toContain('could not load');
    expect(root.querySelector('bx-load-failure button')?.textContent).toBe('Reload page');
    expect(root.querySelector('h1')).toBeNull();
    expect(root.querySelector('main')).toBeNull();
    expect(root.querySelector('router-outlet')).not.toBeNull();
  });
});

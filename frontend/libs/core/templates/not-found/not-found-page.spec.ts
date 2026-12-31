import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { PublicModuleState } from '@basic/api';
import { PAGE_FRAME_OPTIONS, PageHead } from '@basic/components';
import { of } from 'rxjs';

import { find } from '../../testing/dom';
import { settle } from '../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { NotFoundPage } from './not-found-page';

describe('NotFoundPage', () => {
  it('says the page does not exist and leads back to the start page of the active language', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: PublicModuleState, useValue: { publicActive: () => of(true) } },
        provideRouter([]),
      ],
    });
    await useLanguage('de');
    const fixture = TestBed.createComponent(NotFoundPage);

    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;

    expect(find(root, 'h1').textContent).toBe('Seite nicht gefunden');
    expect(find(root, 'a').getAttribute('href')).toBe('/de');
    expect(find(root, 'bx-page-head').getAttribute('data-align')).toBe('content');
    expect(find(root, '.actions').classList).toContain('content');
    expect(root.querySelector('bx-contact-cta')).toBeNull();
  });
  it('omits both contact actions and the closing space when Contact is off', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([]),
        { provide: PublicModuleState, useValue: { publicActive: () => of(false) } },
        { provide: PAGE_FRAME_OPTIONS, useValue: { closing: { titleKey: 'page.cta.title' } } },
      ],
    });
    await useLanguage('de');
    const fixture = TestBed.createComponent(NotFoundPage);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(Array.from(root.querySelectorAll('.actions a'), a => a.getAttribute('href'))).toEqual([
      '/de',
    ]);
    expect(root.querySelector('bx-contact-cta, .with-closing')).toBeNull();
  });

  it('uses the project head and places a closing band after the actions on the content edge', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        { provide: PublicModuleState, useValue: { publicActive: () => of(true) } },
        provideRouter([]),
        {
          provide: PAGE_FRAME_OPTIONS,
          useValue: {
            head: {
              tone: 'dark-gradient',
              lead: 'regular',
              breadcrumbDensity: 'compact',
              breadcrumbTone: 'muted',
              breadcrumbHome: true,
              eyebrow: { key: 'shell.home' },
            },
            closing: { titleKey: 'page.cta.title' },
          },
        },
      ],
    });
    await useLanguage('en');
    const fixture = TestBed.createComponent(NotFoundPage);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    const head = find(root, 'bx-page-head');
    expect(head.getAttribute('data-tone')).toBe('dark-gradient');
    expect(head.getAttribute('data-align')).toBe('content');
    expect(head.getAttribute('data-lead')).toBe('regular');
    const component = fixture.debugElement.query(By.directive(PageHead))
      .componentInstance as PageHead;
    expect(component.breadcrumbDensity()).toBe('compact');
    expect(component.breadcrumbTone()).toBe('muted');
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('.hero img, .band')).toBeNull();
    expect(find(root, '.eyebrow span').textContent).toBe('Home');
    expect(root.querySelectorAll('bx-breadcrumbs li')).toHaveLength(2);
    expect(find(root, '.actions').classList).toContain('content');
    expect(find(root, '.actions').nextElementSibling?.tagName).toBe('BX-CONTACT-CTA');
    expect(root.querySelectorAll('.actions a')).toHaveLength(2);
  });

  it('keeps an explicit reading-column alignment for both the head and its actions', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideCoreTexts(),
        provideRouter([]),
        { provide: PAGE_FRAME_OPTIONS, useValue: { head: { align: 'column' } } },
      ],
    });
    const fixture = TestBed.createComponent(NotFoundPage);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(find(root, 'bx-page-head').getAttribute('data-align')).toBeNull();
    expect(find(root, '.actions').classList).not.toContain('content');
  });
});

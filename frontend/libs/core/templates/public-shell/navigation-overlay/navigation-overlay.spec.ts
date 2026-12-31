import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { NavigationOverlay } from '@basic/templates';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { CoreTexts } from '../../../testing/core-texts';
import { polyfillDialog } from '../../../testing/dialog';
import { find } from '../../../testing/dom';
import { settle } from '../../../testing/settle';

beforeAll(polyfillDialog);

async function render(): Promise<ComponentFixture<NavigationOverlay>> {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: '**', children: [] }]),
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });
  await firstValueFrom(TestBed.inject(TranslocoService).load('en'));
  const fixture = TestBed.createComponent(NavigationOverlay);
  fixture.componentRef.setInput('items', [
    {
      label: 'Section',
      href: '/en/contact?topic=test#form',
      current: true,
      children: [{ label: 'Child', href: '/en/contact/child', current: true }],
      linkParent: true,
    },
  ]);
  await settle(fixture);
  document.body.append(fixture.nativeElement as HTMLElement);
  return fixture;
}

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.style.removeProperty('overflow');
});

describe('NavigationOverlay public entry point', () => {
  it('keeps ancestors and fragments, focuses the modal and restores the opener and prior scroll style', async () => {
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    const opener = document.createElement('button');
    document.body.append(opener);
    document.documentElement.style.setProperty('overflow', 'auto');
    const dialog = find<HTMLDialogElement>(root, 'dialog');
    expect(dialog.open).toBe(false);
    fixture.componentInstance.show(opener);
    await settle(fixture);
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute('data-placement')).toBe('fullscreen');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(find(dialog, 'header button'));
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(find(root, 'a').getAttribute('href')).toBe('/en/contact?topic=test#form');
    expect(find(root, 'a').getAttribute('aria-current')).toBe('page');
    expect(root.querySelector('button.toggle[data-current]')).not.toBeNull();
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await settle(fixture);
    expect(dialog.open).toBe(false);
    expect(fixture.componentInstance.open()).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(document.documentElement.style.overflow).toBe('auto');
  });

  it('closes on a repeated link or router navigation and releases its scroll lock on destruction', async () => {
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    await TestBed.inject(Router).navigateByUrl('/en/contact?topic=test#form');
    await settle(fixture);
    fixture.componentInstance.open.set(true);
    await settle(fixture);
    const link = find(root, 'a');
    link.addEventListener('click', event => event.preventDefault());
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle(fixture);
    expect(fixture.componentInstance.open()).toBe(false);
    fixture.componentInstance.open.set(true);
    await settle(fixture);
    await TestBed.inject(Router).navigateByUrl('/en/other');
    await settle(fixture);
    expect(fixture.componentInstance.open()).toBe(false);
    fixture.componentInstance.open.set(true);
    await settle(fixture);
    fixture.destroy();
    expect(document.documentElement.style.overflow).toBe('');
  });
});

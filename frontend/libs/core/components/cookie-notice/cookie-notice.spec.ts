import { DeferBlockBehavior, DeferBlockState, TestBed } from '@angular/core/testing';

import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { CookieNotice } from './cookie-notice';

describe('CookieNotice', () => {
  it('offers text and a privacy link without JavaScript controls', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage();
    const fixture = TestBed.createComponent(CookieNotice);
    fixture.componentRef.setInput('privacy', '/en/privacy');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe('Cookie notice');
    expect(root.textContent).toContain('External videos load only if you agree.');
    expect(root.querySelector('a')?.getAttribute('href')).toBe('/en/privacy');
    expect(root.querySelector('.actions')?.hasAttribute('inert')).toBe(true);
    expect(root.querySelector('.actions')?.getAttribute('aria-hidden')).toBe('true');
    fixture.componentRef.setInput('example', true);
    fixture.detectChanges();
    expect(root.querySelector('[role="region"], section[aria-label]')).toBeNull();
    expect(root.querySelector('h2')?.textContent).toBe('Cookie notice');
  });

  it('keeps the privacy link and direct choices when settings fail', async () => {
    TestBed.configureTestingModule({
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [provideCoreTexts()],
    });
    await useLanguage();
    const fixture = TestBed.createComponent(CookieNotice);
    fixture.componentRef.setInput('privacy', '/en/privacy');
    fixture.componentRef.setInput('interactive', true);
    const choose = jest.fn();
    fixture.componentInstance.choice.subscribe(choose);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(await fixture.getDeferBlocks()).toHaveLength(0);
    root.querySelectorAll('button')[2]?.click();
    fixture.detectChanges();
    const [settings] = await fixture.getDeferBlocks();
    expect(root.querySelector('[role="status"]')).toBeNull();
    await settings?.render(DeferBlockState.Loading);
    expect(root.querySelector('[role="status"]')?.textContent).toBe('Loading');
    await settings?.render(DeferBlockState.Error);
    expect(root.querySelector('[role="status"]')).toBeNull();
    expect([...root.querySelectorAll('button')].at(-1)?.textContent?.trim()).toBe('Reload page');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('could not load');
    expect(root.querySelector('a')?.getAttribute('href')).toBe('/en/privacy');
    expect(choose).not.toHaveBeenCalled();
    root.querySelector('button')?.click();
    expect(choose).toHaveBeenCalledWith(false);
  });

  it('keeps acceptance and rejection equal and changes nothing until a choice is saved', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage();
    const fixture = TestBed.createComponent(CookieNotice);
    fixture.componentRef.setInput('privacy', '/en/privacy');
    fixture.componentRef.setInput('interactive', true);
    const choose = jest.fn();
    fixture.componentInstance.choice.subscribe(choose);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(
      [...root.querySelectorAll('bx-button')].map(button => button.getAttribute('data-variant')),
    ).toEqual(['secondary', 'secondary', 'secondary']);
    const buttons = root.querySelectorAll('button');
    buttons[2]?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(choose).not.toHaveBeenCalled();
    expect(root.querySelector('input')?.checked).toBe(false);
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(choose).not.toHaveBeenCalled();
    root.querySelector('input')?.click();
    fixture.detectChanges();
    [...root.querySelectorAll('button')].at(-1)?.click();
    expect(choose).toHaveBeenLastCalledWith(true);
    buttons[0]?.click();
    expect(choose).toHaveBeenLastCalledWith(false);
    buttons[1]?.click();
    expect(choose).toHaveBeenLastCalledWith(true);
  });
});

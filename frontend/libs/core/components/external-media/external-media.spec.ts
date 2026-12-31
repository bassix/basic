import { TestBed } from '@angular/core/testing';

import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { ExternalMedia } from './external-media';

describe('ExternalMedia', () => {
  it('names the provider without a resource and distinguishes one-video from stored permission', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage();
    const fixture = TestBed.createComponent(ExternalMedia);
    fixture.componentRef.setInput('provider', 'Vimeo');
    const root = fixture.nativeElement as HTMLElement;
    const load = jest.fn();
    const always = jest.fn();
    fixture.componentInstance.loadVideo.subscribe(load);
    fixture.componentInstance.always.subscribe(always);
    fixture.detectChanges();
    expect(root.textContent).toContain('To show this video from Vimeo we need your consent.');
    expect(root.querySelector('[src], img, iframe, button')).toBeNull();
    fixture.componentRef.setInput('interactive', true);
    fixture.detectChanges();
    root.querySelectorAll('button')[0]?.click();
    expect(load).toHaveBeenCalledTimes(1);
    expect(always).not.toHaveBeenCalled();
    root.querySelectorAll('button')[1]?.click();
    expect(always).toHaveBeenCalledTimes(1);
  });
});

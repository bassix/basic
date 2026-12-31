import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { provideCoreTexts, useLanguage } from '../../testing/texts';

import { SectionFooter } from './section-footer';

it('reflects unsaved changes in the section controls', async () => {
  TestBed.configureTestingModule({ providers: [...provideCoreTexts(), provideRouter([])] });
  await useLanguage();
  const fixture = TestBed.createComponent(SectionFooter);
  const root = fixture.nativeElement as HTMLElement;
  const save = jest.fn(),
    discard = jest.fn();
  fixture.componentInstance.save.subscribe(save);
  fixture.componentInstance.discard.subscribe(discard);
  fixture.componentRef.setInput('changes', 0);
  fixture.detectChanges();
  expect(root.querySelector('button')?.disabled).toBe(true);
  expect(root.textContent).not.toContain('Discard');
  fixture.componentRef.setInput('changes', 2);
  fixture.detectChanges();
  expect(root.textContent).toContain('2 unsaved changes');
  const buttons = root.querySelectorAll('button');
  buttons.item(0).click();
  expect(discard).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  buttons.item(1).click();
  expect(save).toHaveBeenCalledTimes(1);
});

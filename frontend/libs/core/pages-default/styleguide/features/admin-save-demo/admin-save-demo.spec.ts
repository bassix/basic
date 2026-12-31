import { TestBed } from '@angular/core/testing';

import { settle } from '../../../../testing/settle';
import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { AdminSaveDemo } from './admin-save-demo';

it('keeps both recovery actions demonstrable without performing a save or reloading the page', async () => {
  TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
  await useLanguage('en');
  const fixture = TestBed.createComponent(AdminSaveDemo);
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  for (const label of ['Retry save', 'Reload saved details']) {
    const button = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      button => button.textContent?.trim() === label,
    );
    expect(button?.disabled).toBe(false);
    button?.click();
    await settle(fixture);
    expect(root.querySelector('bx-admin-save-recovery')?.classList.contains('shown')).toBe(true);
    expect(root.textContent).toContain('The save outcome is unknown.');
  }
});

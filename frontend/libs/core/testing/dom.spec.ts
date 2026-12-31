import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { Alert } from '../components/alert/alert';

import { settleAlerts } from './dom';
import { provideCoreTexts, useLanguage } from './texts';

@Component({
  selector: 'bx-test-late-alert',
  imports: [Alert],
  template: '@if (shown()) {<bx-alert>1 changed, 1 skipped.</bx-alert>}',
})
class LateAlert {
  public readonly shown = signal(false);
}

describe('settleAlerts', () => {
  it('waits for the text of an alert that the last render creates', async () => {
    TestBed.configureTestingModule({ providers: provideCoreTexts() });
    await useLanguage();
    const fixture = TestBed.createComponent(LateAlert);
    const root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    fixture.componentInstance.shown.set(true);
    fixture.detectChanges();
    // The state in which the list specs read an empty result on a busy machine (#2318).
    expect(root.querySelector('bx-alert')?.textContent).toBe('');

    await settleAlerts(fixture);
    expect(root.querySelector('bx-alert')?.textContent).toContain('1 changed, 1 skipped.');
  });

  it('names an alert that never gets its text', async () => {
    const nativeElement = document.createElement('div');
    nativeElement.innerHTML = '<bx-alert><div class="alert"></div></bx-alert>';

    await expect(settleAlerts({ detectChanges: jest.fn(), nativeElement })).rejects.toThrow(
      'a bx-alert kept its empty live region for ten frames',
    );
  });
});

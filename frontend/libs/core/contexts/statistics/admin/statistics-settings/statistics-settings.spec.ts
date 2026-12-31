import { TestBed } from '@angular/core/testing';
import { ApiError } from '@basic/api';
import { firstValueFrom, throwError } from 'rxjs';

import { find, plainText, settleAlerts } from '../../../../testing/dom';
import {
  button,
  checkbox,
  control,
  detect,
  host,
  READER,
  renderSettings,
  submit,
  texts,
  type,
  update,
} from '../../../../testing/settings';

import { StatisticsSettingsPage } from './statistics-settings';

afterEach(() => localStorage.clear());

describe('StatisticsSettingsPage', () => {
  it.each(['retry', 'reload'] as const)(
    'retains the pending immediate switch on timeout and completes its %s',
    async action => {
      const api = await renderSettings(StatisticsSettingsPage, 'statistics/settings');
      const save = jest
        .spyOn(api, 'save')
        .mockReturnValueOnce(throwError(() => new ApiError(0, { code: 'mutation_timeout' })));
      await type(control('Keep daily numbers for (days)'), '21');
      checkbox('Respect the browser’s privacy signal').click();
      await update();
      button('Count them').click();
      await update();
      expect(save).toHaveBeenCalledTimes(1);
      expect(checkbox('Respect the browser’s privacy signal').checked).toBe(false);
      expect(control('Keep daily numbers for (days)').value).toBe('21');
      const dialog = find<HTMLDialogElement>(host, 'dialog[open]');
      expect(dialog.textContent).toContain('The save outcome is unknown.');
      expect(dialog.textContent).not.toContain('The settings could not be saved.');
      button(action === 'retry' ? 'Retry save' : 'Reload saved details').click();
      await update();
      expect(host.querySelector('dialog[open]')).toBeNull();
      expect(checkbox('Respect the browser’s privacy signal').checked).toBe(action !== 'retry');
      expect(save).toHaveBeenCalledTimes(action === 'retry' ? 2 : 1);
      expect(control('Keep daily numbers for (days)').value).toBe(
        action === 'retry' ? '21' : '400',
      );
    },
  );

  it.each([
    ['a section', submit],
    [
      'an immediate switch',
      async () => {
        if (!host.querySelector('dialog[open]'))
          checkbox('Respect the browser’s privacy signal').click();
        await update();
        button('Count them').click();
        await update();
      },
    ],
  ])(
    'says only how long to wait when saving %s is limited, until the next try',
    async (_, save) => {
      const api = await renderSettings(StatisticsSettingsPage, 'statistics/settings');
      const sent = jest
        .spyOn(api, 'save')
        .mockReturnValueOnce(throwError(() => new ApiError(429, { retryAfter: 125 })));
      const said = async (): Promise<string[]> => {
        await settleAlerts({ detectChanges: detect, nativeElement: host });
        return Array.from(host.querySelectorAll('bx-alert .text, [role=alert]'), plainText);
      };
      await type(control('Keep daily numbers for (days)'), '21');
      await save();
      expect(sent).toHaveBeenCalledTimes(1);
      expect(await said()).toEqual(['Please try again in 2 minutes, 5 seconds.']);
      expect(control('Keep daily numbers for (days)').value).toBe('21');
      await save();
      expect(sent).toHaveBeenCalledTimes(2);
      expect(await said()).toEqual([]);
    },
  );

  it('keeps retention and the privacy preview in Statistics with activation only in Modules', async () => {
    const api = await renderSettings(StatisticsSettingsPage, 'statistics/settings');
    const save = jest.spyOn(api, 'save');
    expect(host.querySelector('a[href="/modules"]')?.textContent).toContain('Manage activation');
    expect(texts('bx-switch')).not.toContain('Count visits');
    expect(host.querySelector('.usage-copy')?.textContent).toContain('Audience measurement');
    expect(control('Keep daily numbers for (days)').type).toBe('number');
    expect(save).not.toHaveBeenCalled();
  });

  it('confirms privacy signals separately and preserves unrelated unsaved fields and focus', async () => {
    const api = await renderSettings(StatisticsSettingsPage, 'statistics/settings');
    const save = jest.spyOn(api, 'save');
    await type(control('Keep daily numbers for (days)'), '21');
    document.body.append(host);
    const toggle = checkbox('Respect the browser’s privacy signal');
    toggle.focus();
    toggle.click();
    await update();
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Count visitors who object?');
    expect(save).not.toHaveBeenCalled();
    button('Cancel').click();
    await update();
    expect(toggle.checked).toBe(true);
    toggle.click();
    await update();
    button('Count them').click();
    await update();
    expect(save).toHaveBeenLastCalledWith(
      'security',
      expect.objectContaining({
        confirmPrivacySignals: true,
        rememberDays: 14,
        usage: { enabled: false, retentionDays: 400, respectPrivacySignals: false },
      }),
    );
    expect((await firstValueFrom(api.get('security'))).usage?.respectPrivacySignals).toBe(false);
    expect(control('Keep daily numbers for (days)').value).toBe('21');
    expect(document.activeElement).toBe(toggle);
    expect(host.querySelector('dialog[open]')).toBeNull();
  });

  it('keeps a failed privacy confirmation open and respects read-only permission', async () => {
    const api = await renderSettings(StatisticsSettingsPage, 'statistics/settings');
    jest.spyOn(api, 'save').mockReturnValueOnce(throwError(() => new ApiError(500)));
    checkbox('Respect the browser’s privacy signal').click();
    await update();
    button('Count them').click();
    await update();
    expect(host.querySelector('dialog[open]')).not.toBeNull();
    expect((await firstValueFrom(api.get('security'))).usage?.respectPrivacySignals).toBe(true);
    expect(host.querySelector('dialog[open]')?.textContent).toContain(
      'The settings could not be saved.',
    );
    TestBed.resetTestingModule();
    await renderSettings(StatisticsSettingsPage, 'statistics/settings', { account: READER });
    expect(checkbox('Respect the browser’s privacy signal').disabled).toBe(true);
    expect(texts('bx-switch')).not.toContain('Count visits');
  });
});

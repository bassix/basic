import { getDebugNode } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError } from '@basic/api';
import { FAKE_ADMIN, FakeSettingsAdminApi } from '@basic/api/fake';
import { firstValueFrom, Subject } from 'rxjs';

import { find } from '../../../../testing/dom';
import {
  button,
  checkbox,
  host,
  READER,
  renderSettings,
  submit,
  texts,
  update,
} from '../../../../testing/settings';

import { CustomersSettingsPage } from './customers-settings';

afterEach(() => localStorage.clear());

describe('CustomersSettingsPage', () => {
  it('keeps customer controls out of loading and failed reads, and offers a retry', async () => {
    const pending = new Subject<never>();
    const read = jest.spyOn(FakeSettingsAdminApi.prototype, 'get').mockReturnValueOnce(pending);
    await renderSettings(CustomersSettingsPage, 'customers/settings', {
      account: { ...FAKE_ADMIN, modules: ['customers'] },
    });
    expect(host.querySelector('bx-skeleton')).not.toBeNull();
    expect(host.querySelector('#settings-customers')).toBeNull();
    pending.error(new ApiError(503));
    await update();
    expect(host.querySelector('bx-skeleton')).toBeNull();
    expect(host.querySelector('#settings-customers')).toBeNull();
    expect(texts('[role="alert"]')).toEqual([
      expect.stringContaining('The settings could not be loaded.'),
    ]);
    read.mockRestore();
    button('Try again').click();
    await update();
    expect(find(host, '#settings-customers').textContent.trim()).toBe('Customers');
    expect(host.querySelector('bx-customer-module-switch input')).toBeNull();
  });

  it.each([
    [409, 'version_conflict'],
    [503, 'store_unavailable'],
  ])('retains the unsaved registration choice after save refusal %s', async (status, code) => {
    const api = await renderSettings(CustomersSettingsPage, 'customers/settings', {
      account: { ...FAKE_ADMIN, modules: ['customers', 'customer_account'] },
    });
    find<HTMLInputElement>(host, 'input[type="radio"][value="open"]').click();
    await update();
    const before = await firstValueFrom(api.get('identity'));
    jest.spyOn(api, 'save').mockImplementationOnce(() => {
      throw new ApiError(status, { code });
    });
    await submit();
    expect(find<HTMLInputElement>(host, 'input[type="radio"][value="open"]').checked).toBe(true);
    expect(texts('[role="alert"]')).toEqual([
      expect.stringContaining('The settings could not be saved.'),
    ]);
    expect(await firstValueFrom(api.get('identity'))).toEqual(before);
  });

  it('shows the active module, manifest dependencies and the management row', async () => {
    await renderSettings(CustomersSettingsPage, 'customers/settings', {
      account: { ...FAKE_ADMIN, modules: ['customers', 'customer_account'] },
    });
    const header = find(host, 'bx-module-settings-header');
    expect(header.textContent).toContain('Module on');
    expect(header.textContent).not.toContain('requires E-mail');
    expect(
      getDebugNode(find(header, 'bx-button'))?.injector.get(RouterLink).urlTree?.toString(),
    ).toBe('/modules#m-customers');
    expect(host.querySelector('#settings-site')).toBeNull();
  });

  it('shows registration with customers active and saves it with Identity', async () => {
    const api = await renderSettings(CustomersSettingsPage, 'customers/settings', {
      account: {
        ...FAKE_ADMIN,
        modules: [...(FAKE_ADMIN.modules ?? []), 'customers', 'customer_account'],
      },
    });
    expect(find(host, '#settings-customers').textContent.trim()).toBe('Customer accounts');
    const choice = find<HTMLInputElement>(host, 'input[type="radio"][value="open"]');
    choice.click();
    await update();
    const save = jest.spyOn(api, 'save');
    await submit();
    expect(save).toHaveBeenCalledWith(
      'identity',
      expect.objectContaining({ registration: 'open' }),
    );
    expect(await firstValueFrom(api.get('identity'))).toMatchObject({ registration: 'open' });
  });

  it('keeps customer registration read-only without identity write permission', async () => {
    await renderSettings(CustomersSettingsPage, 'customers/settings', {
      account: { ...READER, modules: ['customers', 'customer_account'] },
    });
    expect(host.querySelectorAll('bx-customer-module-switch input')).toHaveLength(4);
    expect(find<HTMLFieldSetElement>(host, 'bx-customer-module-switch fieldset').disabled).toBe(
      true,
    );
    expect(
      Array.from(host.querySelectorAll<HTMLInputElement>('bx-customer-module-switch input')).every(
        input => input.matches(':disabled'),
      ),
    ).toBe(true);
  });

  it('shows the account icon of the website header as stored and saves the choice (R-91-05)', async () => {
    const label = 'Show the account icon in the website header';
    const api = await renderSettings(CustomersSettingsPage, 'customers/settings', {
      account: { ...FAKE_ADMIN, modules: ['customers', 'customer_account'] },
    });

    expect(checkbox(label).checked).toBe(true);

    checkbox(label).click();
    await update();
    expect(find(host, 'bx-customer-module-switch .status').textContent).toContain(
      '1 unsaved change',
    );

    const save = jest.spyOn(api, 'save');

    await submit();

    expect(save).toHaveBeenCalledWith(
      'identity',
      expect.objectContaining({ accountHeaderLink: false }),
    );
    expect(await firstValueFrom(api.get('identity'))).toMatchObject({ accountHeaderLink: false });
    expect(checkbox(label).checked).toBe(false);
  });
});

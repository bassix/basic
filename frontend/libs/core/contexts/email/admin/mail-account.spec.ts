import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ApiError, type MailAccount, MailAccountApi, type MailAccountUpdate } from '@basic/api';
import { AdminSession } from '@basic/contexts/accounts/admin/auth';
import { AdminLanguage, AdminTranslationLoader } from '@basic/features/admin-language';
import { SUPPORTED_LOCALES } from '@basic/i18n';
import { provideTransloco } from '@jsverse/transloco';
import { Observable, of, throwError } from 'rxjs';

import { frame } from '../../../testing/dom';

import { AdminMailAccount } from './mail-account';

const account: MailAccount = {
  id: 'active',
  version: 1,
  label: 'Primary mailbox',
  fromName: '',
  runtime: { mode: 'staging', route: 'sink' },
  smtp: {
    host: 'smtp.example.test',
    port: 587,
    encryption: 'starttls',
    username: 'mailer',
    hasPassword: true,
    password: 'canary-smtp-2134',
    verified: false,
    activated: false,
  },
  imap: {
    host: '',
    port: 993,
    encryption: 'tls',
    username: '',
    hasPassword: false,
    verified: false,
  },
};

describe('AdminMailAccount', () => {
  let fixture: ComponentFixture<AdminMailAccount>;
  let get: jest.Mock<ReturnType<MailAccountApi['get']>, []>;
  let save: jest.Mock<ReturnType<MailAccountApi['save']>, Parameters<MailAccountApi['save']>>;
  let verify: jest.Mock<
    ReturnType<MailAccountApi['verifySmtp']>,
    Parameters<MailAccountApi['verifySmtp']>
  >;
  let verifyImap: jest.Mock<
    ReturnType<MailAccountApi['verifyImap']>,
    Parameters<MailAccountApi['verifyImap']>
  >;
  let sendTest: jest.Mock<
    ReturnType<MailAccountApi['sendTestMail']>,
    Parameters<MailAccountApi['sendTestMail']>
  >;
  let testStatus: jest.Mock<
    ReturnType<MailAccountApi['testMailStatus']>,
    Parameters<MailAccountApi['testMailStatus']>
  >;
  let testRecipients: jest.Mock<ReturnType<MailAccountApi['testRecipients']>, []>;
  let sent: MailAccountUpdate | undefined;

  beforeEach(async () => {
    sent = undefined;
    get = jest.fn(() => of(account));
    save = jest.fn((value: MailAccountUpdate) => {
      sent = value;
      return throwError(() => new ApiError(409));
    });
    verify = jest.fn<
      ReturnType<MailAccountApi['verifySmtp']>,
      Parameters<MailAccountApi['verifySmtp']>
    >(() =>
      of({
        account: {
          ...account,
          version: account.version + 1,
          runtime: { mode: 'staging', route: 'account' },
          smtp: { ...account.smtp, verified: true, activated: true },
        },
        verified: true,
        activated: true,
        errorCode: null,
        stages: [
          { name: 'connect', status: 'passed' },
          { name: 'ehlo', status: 'passed' },
          { name: 'tls', status: 'passed' },
          { name: 'auth', status: 'passed' },
          { name: 'rset', status: 'passed' },
        ],
      }),
    );
    verifyImap = jest.fn<
      ReturnType<MailAccountApi['verifyImap']>,
      Parameters<MailAccountApi['verifyImap']>
    >(() =>
      of({
        account: {
          ...account,
          version: 2,
          copyMode: 'imap' as const,
          sentFolder: 'Sent',
          imap: { ...account.imap, verified: true },
        },
        verified: true,
        folders: ['Sent', 'Archive'],
        detectedSent: 'Sent',
        canAppend: null,
        errorCode: null,
      }),
    );
    sendTest = jest.fn<
      ReturnType<MailAccountApi['sendTestMail']>,
      Parameters<MailAccountApi['sendTestMail']>
    >(() => throwError(() => new ApiError(0)));
    testStatus = jest.fn<
      ReturnType<MailAccountApi['testMailStatus']>,
      Parameters<MailAccountApi['testMailStatus']>
    >(() => of({ status: 'accepted' as const }));
    testRecipients = jest.fn(() => of({ items: ['recipient@example.test'] }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AdminSession,
          useValue: { can: () => true },
        },
        {
          provide: MailAccountApi,
          useValue: {
            get,
            save,
            verifySmtp: verify,
            verifyImap,
            sendTestMail: sendTest,
            testMailStatus: testStatus,
            testRecipients,
          },
        },
        provideTransloco({
          config: { availableLangs: [...SUPPORTED_LOCALES], defaultLang: 'en' },
          loader: AdminTranslationLoader,
        }),
      ],
    });
    await TestBed.inject(AdminLanguage).choose('en');
    fixture = TestBed.createComponent(AdminMailAccount);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(resolve => setTimeout(resolve, 10));
    await frame();
    fixture.detectChanges();
  });

  it('shows and copies the stored value without putting it into a login input', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(host.ownerDocument.defaultView?.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    expect(host.querySelector('output')?.textContent).toBe('canary-smtp-2134');
    expect(Array.from(host.querySelectorAll('input')).map(input => input.value)).not.toContain(
      'canary-smtp-2134',
    );
    host.querySelector<HTMLButtonElement>('.credential button')?.click();
    await fixture.whenStable();
    expect(writeText).toHaveBeenCalledWith('canary-smtp-2134');
    writeText.mockRejectedValueOnce(new Error('canary-private-error'));
    host.querySelector<HTMLButtonElement>('.credential button')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(host.querySelector('.credential [role="alert"]')?.textContent).toContain(
      'The value could not be copied',
    );
    expect(host.textContent).not.toContain('canary-private-error');
  });

  it('names the owner details as the source of the footer and the internal recipients', () => {
    const card = (fixture.nativeElement as HTMLElement).querySelector(
      '[aria-labelledby="mail-account"]',
    );
    expect(card?.querySelector('.note')?.textContent).toContain('website owner details');
    expect(card?.querySelector('.note a')?.getAttribute('href')).toBe(
      '/settings/website#settings-operator',
    );
  });

  it('saves one section against the last version and keeps a sibling draft', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const sender = host.querySelectorAll('input').item(1);
    sender.value = 'Changed sender';
    sender.dispatchEvent(new Event('input'));
    const signature = host.querySelectorAll('textarea').item(0);
    signature.value = 'Pending signature';
    signature.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    save.mockReturnValueOnce(of({ ...account, version: 2, fromName: sender.value }));
    host
      .querySelectorAll<HTMLButtonElement>(
        '[aria-labelledby="mail-account"] bx-section-footer button',
      )
      .item(1)
      .click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(save.mock.calls[0]?.[0]).toMatchObject({ fromName: 'Changed sender', signature: {} });
    expect(signature.value).toBe('Pending signature');
    expect(
      host.querySelector('[aria-labelledby="mail-signature"] bx-section-footer')?.textContent,
    ).toContain('1 unsaved change');
  });
  it('keeps the stored password visible when saving a sender name without a replacement password', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const fromName = host.querySelectorAll('input').item(1);
    expect(host.querySelector('output')?.textContent).toBe('canary-smtp-2134');
    fromName.value = 'Changed sender';
    fromName.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    save.mockReturnValueOnce(
      of({
        ...account,
        version: 2,
        fromName: fromName.value,
        smtp: { ...account.smtp, password: undefined },
      }),
    );
    host.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].fromName).toBe('Changed sender');
    expect(save.mock.calls[0]?.[0].smtp).not.toHaveProperty('password');
    expect(host.querySelector('output')?.textContent).toBe('canary-smtp-2134');
  });

  it('updates the displayed password after a metadata-only save and removes it on clear', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const field = host.querySelector<HTMLInputElement>('#mail-smtp + .fields input[type=password]');
    if (!field) throw new Error('Missing replacement field');
    const submit = async (): Promise<void> => {
      host.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    save.mockReturnValueOnce(of({ ...account, smtp: { ...account.smtp, password: undefined } }));
    field.value = 'canary-replaced-2134';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await submit();
    expect(host.querySelector('output')?.textContent).toBe('canary-replaced-2134');
    expect(field.value).toBe('');
    save.mockReturnValueOnce(
      of({ ...account, smtp: { ...account.smtp, password: undefined, hasPassword: false } }),
    );
    [...host.querySelectorAll('button')]
      .find(button => button.textContent?.includes('Clear stored password'))
      ?.click();
    fixture.detectChanges();
    await submit();
    expect(host.querySelector('output')).toBeNull();
  });

  it('keeps a draft after a stale-version response and keeps the replacement blank', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const inputs = host.querySelectorAll('input');
    const hostInput = inputs.item(2);
    const form = host.querySelector('form');
    if (hostInput === null || form === null) throw new Error('mail account form was not rendered');
    hostInput.value = 'draft.example.test';
    hostInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(sent?.version).toBe(1);
    expect(sent?.smtp.host).toBe('draft.example.test');
    expect('password' in (sent?.smtp ?? {})).toBe(false);
    expect(inputs.item(2)?.value).toBe('draft.example.test');
    expect(inputs.item(5)?.value).toBe('');
    expect(fixture.componentInstance.canLeave()).not.toBe(true);
  });

  it('sends reply, copy, pause and locale signatures with the existing full account PUT', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const reply = host.querySelector<HTMLInputElement>(
      'section[aria-labelledby="mail-policy"] fieldset input[type="checkbox"]',
    );
    if (!reply) throw new Error('reply policy switch missing');
    reply.checked = true;
    reply.dispatchEvent(new Event('change'));
    const copy = host.querySelector<HTMLSelectElement>(
      'section[aria-labelledby="mail-copy"] select',
    );
    if (!copy) throw new Error('copy mode control missing');
    copy.value = 'provider';
    copy.dispatchEvent(new Event('change'));
    const pause = host.querySelector<HTMLInputElement>(
      'section[aria-labelledby="mail-policy"] div.choice input[type="checkbox"]',
    );
    if (!pause) throw new Error('pause control missing');
    pause.checked = true;
    pause.dispatchEvent(new Event('change'));
    const signature = host.querySelector<HTMLTextAreaElement>(
      'section[aria-labelledby="mail-signature"] textarea',
    );
    if (!signature) throw new Error('signature field missing');
    signature.value = 'Best regards';
    signature.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    host
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await fixture.whenStable();
    expect(sent).toEqual(
      expect.objectContaining({
        version: 1,
        replyMode: 'closed',
        copyMode: 'provider',
        paused: true,
        signature: { en: 'Best regards' },
      }),
    );
    expect(sent?.smtp.host).toBe('smtp.example.test');
    expect(sent?.imap.port).toBe(993);
    expect('password' in (sent?.smtp ?? {})).toBe(false);
  });

  it('selects the stored verified IMAP folder or the placeholder immediately and states that APPEND is untested', async () => {
    const host = fixture.nativeElement as HTMLElement;
    [...host.querySelectorAll('button')]
      .find(button => button.textContent?.includes('Verify IMAP'))
      ?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(verifyImap).toHaveBeenCalledWith(1);
    expect(host.querySelector('output')?.textContent).toBe('canary-smtp-2134');
    const folder = host
      .querySelectorAll<HTMLSelectElement>('section[aria-labelledby="mail-copy"] select')
      .item(1);
    expect(folder?.textContent).toContain('Archive');
    expect(folder?.value).toBe('Sent');
    expect(host.textContent).toContain('APPEND permission has not been tested');

    for (const sentFolder of ['', 'Unavailable']) {
      verifyImap.mockReturnValueOnce(
        of({
          account: {
            ...account,
            version: 3,
            copyMode: 'imap',
            sentFolder,
            imap: { ...account.imap, verified: true },
          },
          verified: true,
          folders: ['Sent', 'Archive'],
          detectedSent: null,
          canAppend: null,
          errorCode: null,
        }),
      );
      [...host.querySelectorAll('button')]
        .find(button => button.textContent?.includes('Verify IMAP'))
        ?.click();
      await fixture.whenStable();
      fixture.detectChanges();
      const unselected = host
        .querySelectorAll<HTMLSelectElement>('section[aria-labelledby="mail-copy"] select')
        .item(1);
      expect(unselected?.value).toBe('');
      expect(unselected?.selectedOptions.item(0)?.textContent).toContain(
        'Choose a verified folder',
      );
    }
    expect(verifyImap).toHaveBeenCalledTimes(3);

    for (const [errorCode, text] of [
      ['mail_server_silent', 'The mail server does not answer. Check host, port'],
      ['mail_time_limit_unavailable', 'Ask your hosting provider for what stands under Details'],
      [
        'mail_starttls_unsupported',
        'STARTTLS does not work for reading the mailbox. Choose TLS and port 993.',
      ],
      ['imap_unavailable', 'IMAP verification failed'],
    ] as const) {
      verifyImap.mockReturnValueOnce(
        of({
          account,
          verified: false,
          folders: [],
          detectedSent: null,
          canAppend: null,
          errorCode,
        }),
      );
      [...host.querySelectorAll('button')]
        .find(button => button.textContent?.includes('Verify IMAP'))
        ?.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(host.textContent).toContain(text);
      expect(host.querySelector('section[aria-labelledby="imap-verification"] details')).toBeNull();
    }
  });

  it('offers the folders when none was recognised, and a failed check takes the place of an earlier success', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const section = (): HTMLElement | null =>
      host.querySelector('section[aria-labelledby="imap-verification"]');
    const check = async (): Promise<void> => {
      [...host.querySelectorAll('button')]
        .find(button => button.textContent?.includes('Verify IMAP'))
        ?.click();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await check();
    expect(section()?.querySelector('[role="status"]')?.textContent).toContain(
      'IMAP authentication and folder list verified.',
    );

    // The account counts as verified until its access data change, also after a failed check.
    verifyImap.mockReturnValueOnce(
      of({
        account: { ...account, version: 3, imap: { ...account.imap, verified: true } },
        verified: false,
        folders: ['Archive', 'INBOX', 'Shipped'],
        detectedSent: null,
        canAppend: null,
        errorCode: 'sent_folder_unavailable',
      }),
    );
    await check();
    expect(section()?.querySelector('[role="status"]')).toBeNull();
    expect(section()?.textContent).not.toContain('This does not prove yet that filing works');
    expect(section()?.querySelector('[role="alert"]')?.textContent).toContain(
      'The sign-in works, but no folder for sent mail was recognised.',
    );
    const [mode, folder] = host.querySelectorAll<HTMLSelectElement>(
      'section[aria-labelledby="mail-copy"] select',
    );
    expect(mode?.value).toBe('none');
    expect([...(folder?.options ?? [])].map(option => option.textContent?.trim())).toContain(
      'Shipped',
    );
    if (folder === undefined) throw new Error('The folder cannot be chosen');
    save.mockImplementationOnce(value => {
      sent = value;
      return of({ ...account, version: 4, sentFolder: 'Shipped' });
    });
    folder.value = 'Shipped';
    folder.dispatchEvent(new Event('change', { bubbles: true }));
    fixture.detectChanges();
    [...host.querySelectorAll('section[aria-labelledby="mail-copy"] button')]
      .find((button): button is HTMLButtonElement => button.textContent?.includes('Save') === true)
      ?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(sent?.sentFolder).toBe('Shipped');

    await check();
    expect(section()?.querySelector('[role="alert"]')).toBeNull();
  });

  it.each([
    [['proc_open'], 'PHP on this server lacks: proc_open.'],
    [['php'], 'Its path can be set with PHP_CLI_PATH.'],
  ])('says at once and lastingly what the server lacks for IMAP: %s', async (missing, detail) => {
    verifyImap.mockReturnValueOnce(
      of({
        account,
        verified: false,
        folders: [],
        detectedSent: null,
        canAppend: null,
        errorCode: 'mail_time_limit_unavailable',
        missing,
      }),
    );
    const host = fixture.nativeElement as HTMLElement;
    [...host.querySelectorAll('button')]
      .find(button => button.textContent?.includes('Verify IMAP'))
      ?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    const alert = host.querySelector('section[aria-labelledby="imap-verification"] [role="alert"]');

    expect(alert?.textContent).toContain('IMAP verification failed');
    expect(alert?.textContent).toContain('Your account data are not the cause');
    expect(alert?.querySelector('details')?.textContent).toContain(detail);
  });

  it('hides STARTTLS for IMAP unless stored, always says why, and keeps SMTP unchanged', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const optionValues = (section: string): string[] =>
      Array.from(
        host.querySelectorAll<HTMLOptionElement>(
          `section[aria-labelledby="${section}"] select option`,
        ),
      ).map(option => option.value);
    const note = 'STARTTLS does not work for reading the mailbox. Choose TLS and port 993.';

    expect(optionValues('mail-smtp')).toEqual(['tls', 'starttls', 'none']);
    expect(
      host.querySelector<HTMLSelectElement>('section[aria-labelledby="mail-smtp"] select')?.value,
    ).toBe('starttls');
    expect(host.querySelector('section[aria-labelledby="mail-smtp"]')?.textContent).not.toContain(
      note,
    );
    expect(optionValues('mail-imap')).toEqual(['tls', 'none']);
    expect(
      host.querySelector<HTMLSelectElement>('section[aria-labelledby="mail-imap"] select')?.value,
    ).toBe('tls');
    expect(host.querySelector('section[aria-labelledby="mail-imap"]')?.textContent).toContain(note);

    get.mockReturnValueOnce(
      of({ ...account, imap: { ...account.imap, port: 143, encryption: 'starttls' } }),
    );
    (fixture.componentInstance as unknown as { load: () => void }).load();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(optionValues('mail-smtp')).toEqual(['tls', 'starttls', 'none']);
    expect(
      host.querySelector<HTMLSelectElement>('section[aria-labelledby="mail-smtp"] select')?.value,
    ).toBe('starttls');
    expect(host.querySelector('section[aria-labelledby="mail-smtp"]')?.textContent).not.toContain(
      note,
    );
    expect(optionValues('mail-imap')).toEqual(['tls', 'starttls', 'none']);
    expect(
      host.querySelector<HTMLSelectElement>('section[aria-labelledby="mail-imap"] select')?.value,
    ).toBe('starttls');
    expect(host.querySelector('section[aria-labelledby="mail-imap"]')?.textContent).toContain(note);
  });

  it.each([
    { violations: [], expected: 'The settings could not be saved. Please try again.' },
    {
      violations: [{ field: 'smtp.host', code: 'invalid' as const }],
      expected: 'This value is not valid.',
    },
    {
      violations: [{ field: 'imap.encryption', code: 'unsupported' as const }],
      expected: 'STARTTLS does not work for reading the mailbox. Choose TLS and port 993.',
    },
  ])(
    'makes a server validation rejection visible while keeping the draft (%j)',
    async ({ violations, expected }) => {
      save.mockReturnValueOnce(throwError(() => new ApiError(422, { violations })));
      const host = fixture.nativeElement as HTMLElement;
      const input = host.querySelectorAll<HTMLInputElement>('input').item(2);
      const form = host.querySelector('form');
      if (input === null || form === null) throw new Error('Account form missing');
      input.value = 'bad host';
      input.dispatchEvent(new Event('input'));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(input.value).toBe('bad host');
      expect(host.textContent).toContain(expected);
      expect(save).toHaveBeenCalledTimes(1);
    },
  );
  it('explains the effective staging route and live-test policy without displaying the allowlist', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(text).toContain('Runtime: staging.');
    expect(text).toContain('Mail is sent to the test inbox and is not delivered to recipients.');
    expect(text).toContain(
      'Live tests additionally require explicit activation and an allowed recipient.',
    );
    expect(text).not.toContain('live-allowlist@example.test');
  });

  it('shows SMTP host and port errors and does not send an invalid form', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const inputs = host.querySelectorAll('input');
    const smtpHost = inputs.item(2);
    const smtpPort = inputs.item(3);
    const form = host.querySelector('form');
    if (smtpHost === null || smtpPort === null || form === null)
      throw new Error('mail account form was not rendered');
    smtpHost.value = '';
    smtpHost.dispatchEvent(new Event('input'));
    smtpPort.value = '65536';
    smtpPort.dispatchEvent(new Event('input'));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(save).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Please fill in this field.');
    expect(host.textContent).toContain('This value is not valid.');
  });

  it('does not activate during configuration save and enables verification only for a clean saved form', () => {
    const host = fixture.nativeElement as HTMLElement;
    const fromName = host.querySelectorAll('input').item(1);
    const verifyButton = Array.from(host.querySelectorAll('button')).find(button =>
      button.textContent?.includes('Verify and activate SMTP'),
    );
    if (fromName === null || verifyButton === undefined)
      throw new Error('verification form was not rendered');
    expect(account.smtp.activated).toBe(false);
    expect(verifyButton.disabled).toBe(false);
    fromName.value = 'Changed sender';
    fromName.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(verifyButton.disabled).toBe(true);
    verifyButton.click();
    expect(verify).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('preserves the loaded account after a stale SMTP verification response', async () => {
    verify.mockImplementationOnce(() =>
      throwError(() => new ApiError(409, { code: 'stale_version' })),
    );
    const host = fixture.nativeElement as HTMLElement;
    const verifyButton = Array.from(host.querySelectorAll('button')).find(button =>
      button.textContent?.includes('Verify and activate SMTP'),
    );
    if (verifyButton === undefined) throw new Error('verification button was not rendered');
    verifyButton.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const state = fixture.componentInstance as unknown as {
      draft: () => { version: number; label: string; fromName: string };
      verificationError: () => string | null;
    };

    expect(state.verificationError()).toBe('stale_version');
    expect(state.draft()).toEqual(
      expect.objectContaining({ version: 1, label: 'Primary mailbox', fromName: '' }),
    );
  });

  it('adopts successful verification and retries an uncertain test send with the same id', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const verifyButton = Array.from(host.querySelectorAll('button')).find(button =>
      button.textContent?.includes('Verify and activate SMTP'),
    );
    if (verifyButton === undefined) throw new Error('verification button was not rendered');
    verifyButton.click();
    fixture.detectChanges();
    await fixture.whenStable();
    await frame();
    fixture.detectChanges();
    expect(verify).toHaveBeenCalledWith(1);
    const state = fixture.componentInstance as unknown as {
      verification: () => {
        verified: boolean;
        activated: boolean;
        errorCode: string | null;
      } | null;
      draft: () => { smtp: { verified: boolean; activated?: boolean } };
    };
    expect(state.verification()).toEqual(
      expect.objectContaining({ verified: true, activated: true, errorCode: null }),
    );
    expect(state.draft().smtp).toEqual(
      expect.objectContaining({ verified: true, activated: true }),
    );
    expect(host.textContent).toContain(
      'SMTP verification succeeded and this account is now selected.',
    );
    expect(host.textContent).toContain('Default mail delivery uses the selected mailbox account.');

    const testForm = host.querySelector<HTMLFormElement>('form.test-form');
    if (testForm === null) throw new Error('test mail form was not rendered');
    const testState = fixture.componentInstance as unknown as {
      canTest: () => boolean;
      testDraft: () => { recipient: string };
      testForm: () => { invalid: () => boolean; recipient: () => { errors: () => unknown[] } };
    };
    expect(testState.canTest()).toBe(true);
    expect(testState.testDraft().recipient).toBe('recipient@example.test');
    expect(testState.testForm().invalid()).toBe(false);
    testForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(sendTest).toHaveBeenCalledTimes(1);
    const first = sendTest.mock.calls[0]?.[0];
    expect(first?.version).toBe(2);
    expect(first?.recipient).toBe('recipient@example.test');
    expect(first?.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );

    sendTest.mockImplementationOnce(_value => of({ intentId: 'intent-1', status: 'queued' }));
    const retry = Array.from(host.querySelectorAll('button')).find(button =>
      button.textContent?.includes('Retry safely with the same request'),
    );
    if (retry === undefined) throw new Error('safe retry action was not shown');
    retry.click();
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(resolve => setTimeout(resolve, 10));
    await frame();
    fixture.detectChanges();

    expect(sendTest).toHaveBeenCalledTimes(2);
    expect(sendTest.mock.calls[1]?.[0].id).toBe(first?.id);
    expect(testStatus).toHaveBeenCalledWith(first?.id);
    expect(host.textContent).toContain('SMTP accepted the test message.');
    expect(host.textContent).toContain('This does not confirm inbox delivery.');
  });

  it('cancels the bounded status poll when the page is destroyed', async () => {
    const host = fixture.nativeElement as HTMLElement;
    const verifyButton = Array.from(host.querySelectorAll('button')).find(button =>
      button.textContent?.includes('Verify and activate SMTP'),
    );
    if (verifyButton === undefined) throw new Error('verification button was not rendered');
    verifyButton.click();
    fixture.detectChanges();
    await fixture.whenStable();
    await frame();
    fixture.detectChanges();

    sendTest.mockImplementationOnce(_value => of({ intentId: 'intent-pending', status: 'queued' }));
    let unsubscribed = false;
    testStatus.mockImplementation(() => new Observable(() => () => (unsubscribed = true)));
    const testForm = host.querySelector<HTMLFormElement>('form.test-form');
    if (testForm === null) throw new Error('test mail form was not rendered');
    testForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await fixture.whenStable();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(testStatus).toHaveBeenCalledTimes(1);

    fixture.destroy();

    expect(unsubscribed).toBe(true);
  });
});

import { Injectable } from '@angular/core';
import { type Observable, of } from 'rxjs';

import {
  type MailAccount,
  MailAccountApi,
  type MailAccountUpdate,
  type MailTestResult,
  type MailTestStatus,
  type MailVerificationResult,
  type MailImapVerificationResult,
} from '../mail-account';

@Injectable()
export class FakeMailAccountApi extends MailAccountApi {
  public newsletterModuleActive = true;
  private account: MailAccount = {
    id: 'fake-mail-account',
    version: 0,
    label: 'Primary mailbox',
    fromName: '',
    replyMode: 'allowed',
    copyMode: 'none',
    sentFolder: '',
    paused: false,
    signature: {},
    runtime: { mode: 'dev', route: 'sink', newsletterBlockedReason: null },
    smtp: {
      host: '',
      port: 587,
      encryption: 'starttls',
      username: '',
      hasPassword: false,
      verified: false,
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
  private view(): MailAccount {
    return {
      ...this.account,
      runtime: {
        ...this.account.runtime,
        newsletterBlockedReason: this.newsletterModuleActive ? null : 'module_off',
      },
    };
  }
  public get(): Observable<MailAccount> {
    return of(this.view());
  }
  public save(value: MailAccountUpdate): Observable<MailAccount> {
    const endpoint = (
      current: MailAccount['smtp'],
      update: MailAccountUpdate['smtp'],
    ): MailAccount['smtp'] => ({
      host: update.host,
      port: update.port,
      encryption: update.encryption,
      username: update.username,
      hasPassword:
        update.password === '' ? false : update.password !== undefined || current.hasPassword,
      verified: false,
    });
    this.account = {
      id: this.account.id,
      version: this.account.version + 1,
      label: value.label,
      fromName: value.fromName,
      replyMode: value.replyMode ?? this.account.replyMode,
      copyMode: value.copyMode ?? this.account.copyMode,
      sentFolder: value.sentFolder ?? this.account.sentFolder,
      paused: value.paused ?? this.account.paused,
      signature: value.signature ?? this.account.signature,
      runtime: this.account.runtime,
      smtp: endpoint(this.account.smtp, value.smtp),
      imap: endpoint(this.account.imap, value.imap),
    };
    return of(this.view());
  }
  public testRecipients(): Observable<{ readonly items: readonly string[] }> {
    return of({ items: ['contact@example.com'] });
  }
  public verifySmtp(_version: number): Observable<MailVerificationResult> {
    const account = {
      ...this.account,
      smtp: { ...this.account.smtp, verified: true, activated: true },
    };
    this.account = { ...account, version: this.account.version + 1 };
    return of({
      account: this.view(),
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
    });
  }
  public verifyImap(_version: number): Observable<MailImapVerificationResult> {
    this.account = {
      ...this.account,
      version: this.account.version + 1,
      imap: { ...this.account.imap, verified: true },
    };
    return of({
      account: this.view(),
      verified: true,
      folders: ['Sent', 'Archive'],
      detectedSent: 'Sent',
      canAppend: null,
      errorCode: null,
    });
  }
  public sendTestMail(_value: {
    version: number;
    id: string;
    recipient: string;
  }): Observable<MailTestResult> {
    return of({ intentId: 'fake-mail-intent', status: 'queued' });
  }
  public testMailStatus(_id: string): Observable<{ status: MailTestStatus }> {
    return of({ status: 'accepted' });
  }
}

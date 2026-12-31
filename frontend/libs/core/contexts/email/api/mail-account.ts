import { Injectable, inject } from '@angular/core';
import { type Observable } from 'rxjs';

import { ApiClient } from '../../../api/api-client';

export type MailEncryption = 'tls' | 'starttls' | 'none';
export type MailRuntimeMode = 'prod' | 'staging' | 'dev' | 'minimal' | 'e2e';
export type MailRuntimeRoute = 'account' | 'environment-bootstrap' | 'sink';
export interface MailRuntime {
  readonly mode: MailRuntimeMode;
  readonly route: MailRuntimeRoute;
  /** Included by the account read; null when the newsletter sending gate is open. */
  readonly newsletterBlockedReason?:
    | 'module_off'
    | 'no_account'
    | 'communication_paused'
    | 'newsletter_held'
    | null;
}
export interface MailEndpoint {
  readonly host: string;
  readonly port: number;
  readonly encryption: MailEncryption;
  readonly username: string;
  readonly hasPassword: boolean;
  readonly password?: string | null;
  readonly verified: boolean;
  readonly activated?: boolean;
  readonly sentFolder?: string;
  readonly folderChoices?: readonly string[];
}
export interface MailAccount {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly fromName: string;
  readonly replyMode?: 'allowed' | 'closed';
  readonly copyMode?: 'none' | 'provider' | 'imap';
  readonly sentFolder?: string;
  readonly paused?: boolean;
  readonly signature?: Readonly<Record<string, string>>;
  readonly runtime: MailRuntime;
  readonly smtp: MailEndpoint;
  readonly imap: MailEndpoint;
}
export interface MailEndpointUpdate {
  readonly host: string;
  readonly port: number;
  readonly encryption: MailEncryption;
  readonly username: string;
  readonly password?: string;
}
export interface MailAccountUpdate {
  readonly version: number;
  readonly label: string;
  readonly fromName: string;
  readonly replyMode?: 'allowed' | 'closed';
  readonly copyMode?: 'none' | 'provider' | 'imap';
  readonly sentFolder?: string;
  readonly paused?: boolean;
  readonly signature?: Readonly<Record<string, string>>;
  readonly smtp: MailEndpointUpdate;
  readonly imap: MailEndpointUpdate;
}

export type MailVerificationStageName = 'connect' | 'ehlo' | 'tls' | 'auth' | 'rset';
export type MailVerificationStageStatus = 'passed' | 'failed' | 'skipped';
export interface MailVerificationStage {
  readonly name: MailVerificationStageName;
  readonly status: MailVerificationStageStatus;
}
export interface MailVerificationResult {
  readonly account: MailAccount;
  readonly verified: boolean;
  readonly activated: boolean;
  readonly stages: readonly MailVerificationStage[];
  readonly errorCode: string | null;
}
export interface MailImapVerificationResult {
  readonly account: MailAccount;
  readonly verified: boolean;
  readonly folders: readonly string[];
  readonly detectedSent: string | null;
  /** LIST and authentication cannot prove APPEND permission; null until filing is attempted. */
  readonly canAppend: boolean | null;
  readonly errorCode: string | null;
  /** With `mail_time_limit_unavailable`: what the PHP of the server lacks, `php` when it cannot be started. */
  readonly missing?: readonly string[];
}
export interface MailTestResult {
  readonly intentId: string;
  readonly status: Exclude<MailTestStatus, null>;
}
export type MailTestStatus =
  | 'queued'
  | 'sending'
  | 'accepted'
  | 'unknown'
  | 'failed'
  | 'cancelled'
  | null;

export abstract class MailAccountApi {
  public abstract get(view?: 'status'): Observable<MailAccount>;
  public abstract save(value: MailAccountUpdate): Observable<MailAccount>;
  public abstract testRecipients(): Observable<{ readonly items: readonly string[] }>;
  public abstract verifySmtp(version: number): Observable<MailVerificationResult>;
  public abstract verifyImap(version: number): Observable<MailImapVerificationResult>;
  public abstract sendTestMail(value: {
    version: number;
    id: string;
    recipient: string;
  }): Observable<MailTestResult>;
  public abstract testMailStatus(id: string): Observable<{ status: MailTestStatus }>;
}

@Injectable()
export class HttpMailAccountApi extends MailAccountApi {
  private readonly api = inject(ApiClient);
  public get(view?: 'status'): Observable<MailAccount> {
    return this.api.get<MailAccount>('/api/admin/mail-account', view ? { view } : {}, {
      cache: false,
    });
  }
  public save(value: MailAccountUpdate): Observable<MailAccount> {
    return this.api.put<MailAccount>('/api/admin/mail-account', value);
  }
  public testRecipients(): Observable<{ readonly items: readonly string[] }> {
    return this.api.get<{ readonly items: readonly string[] }>(
      '/api/admin/mail-account/test-recipients',
      {},
      { cache: false },
    );
  }
  public verifySmtp(version: number): Observable<MailVerificationResult> {
    return this.api.post<MailVerificationResult>('/api/admin/mail-account/verify-smtp', {
      version,
    });
  }
  public verifyImap(version: number): Observable<MailImapVerificationResult> {
    return this.api.post<MailImapVerificationResult>('/api/admin/mail-account/verify-imap', {
      version,
    });
  }
  public sendTestMail(value: {
    version: number;
    id: string;
    recipient: string;
  }): Observable<MailTestResult> {
    return this.api.post<MailTestResult>('/api/admin/mail-account/test-mail', value);
  }
  public testMailStatus(id: string): Observable<{ status: MailTestStatus }> {
    return this.api.get<{ status: MailTestStatus }>(
      `/api/admin/mail-account/test-mail/${encodeURIComponent(id)}`,
      {},
      { cache: false },
    );
  }
}

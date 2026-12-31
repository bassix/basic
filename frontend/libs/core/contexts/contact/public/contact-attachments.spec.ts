import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { ApiError, type FormToken, SiteApi } from '@basic/api';
import { type Observable, of, Subject, throwError } from 'rxjs';

import { find } from '../../../testing/dom';
import { provideCoreTexts, useLanguage } from '../../../testing/texts';
import { ContactApi, type ContactAttachmentEvent, type ContactRequest } from '../api';

import {
  attachmentAccept,
  CONTACT_ATTACHMENTS,
  type ContactAttachmentSettings,
  formatBytes,
  refuseAttachment,
} from './contact-attachments';
import { ContactForm } from './contact-form/contact-form';

const NOW = new Date('2026-10-28T12:00:00Z');
const NOW_S = Math.floor(NOW.getTime() / 1000);
const TOKEN: FormToken = {
  ts0: NOW_S - 10,
  ts: NOW_S - 10,
  nonce: 'a'.repeat(32),
  sig: 'b'.repeat(64),
};
const SETTINGS: ContactAttachmentSettings = { maxFiles: 2, maxBytes: 1024, types: ['pdf'] };
const VALID = {
  name: 'Jo Visitor',
  email: 'jo@example.org',
  subject: 'A question',
  message: 'I would like to know more about your offer.',
};

const pdf = (name = 'plan.pdf', size = 100): File =>
  new File([new Uint8Array(size)], name, { type: 'application/pdf' });

describe('refuseAttachment', () => {
  it('judges count, emptiness, size and the extension in this order', () => {
    const file = (name: string, size: number): { name: string; size: number } => ({ name, size });

    expect(refuseAttachment(file('plan.pdf', 100), SETTINGS, 0)).toBeNull();
    expect(refuseAttachment(file('PLAN.PDF', 1024), SETTINGS, 1)).toBeNull();
    expect(refuseAttachment(file('plan.pdf', 100), SETTINGS, 2)).toBe('tooMany');
    expect(refuseAttachment(file('plan.pdf', 0), SETTINGS, 0)).toBe('empty');
    expect(refuseAttachment(file('plan.pdf', 1025), SETTINGS, 0)).toBe('tooLarge');
    expect(refuseAttachment(file('plan.exe', 100), SETTINGS, 0)).toBe('type');
    expect(refuseAttachment(file('plan', 100), SETTINGS, 0)).toBe('type');
    expect(refuseAttachment(file('plan.pdf.exe', 100), SETTINGS, 0)).toBe('type');
  });

  it('lists every configured type as extension and MIME type in the accept list', () => {
    expect(attachmentAccept(['pdf', 'xlsx', 'dwg'])).toBe(
      '.pdf,application/pdf,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.dwg,image/vnd.dwg',
    );
    expect(attachmentAccept(['pdf'])).toBe('.pdf,application/pdf');
  });

  it('writes sizes for people', () => {
    expect([formatBytes(10), formatBytes(2048), formatBytes(2621440)]).toEqual([
      '1 KB',
      '2 KB',
      '2.5 MB',
    ]);
  });
});

/** The requests of the form; an upload answers what the test releases through its subject. */
class ApiStub {
  public readonly uploads: {
    file: File;
    token: FormToken;
    answer: Subject<ContactAttachmentEvent>;
  }[] = [];
  public readonly sent: ContactRequest[] = [];
  public sendAnswer: ApiError | null = null;
  /** Holds the answer back, as on a slow line. */
  public sending: Subject<{ status: 'accepted' }> | null = null;

  public token(): Observable<FormToken> {
    return of(TOKEN);
  }

  public upload(file: File, token: FormToken): Observable<ContactAttachmentEvent> {
    const answer = new Subject<ContactAttachmentEvent>();

    this.uploads.push({ file, token, answer });

    return answer;
  }

  public send(request: ContactRequest): Observable<{ status: 'accepted' }> {
    this.sent.push(request);

    if (this.sending !== null) return this.sending;

    return this.sendAnswer === null
      ? of({ status: 'accepted' })
      : throwError(() => this.sendAnswer);
  }
}

async function render(settings: ContactAttachmentSettings | null): Promise<{
  api: ApiStub;
  root: HTMLElement;
  tick: (ms?: number) => Promise<void>;
  choose: (...files: File[]) => Promise<void>;
  drop: (...files: File[]) => Promise<void>;
  submit: () => Promise<void>;
}> {
  const api = new ApiStub();

  TestBed.configureTestingModule({
    providers: [
      provideCoreTexts(),
      provideRouter([]),
      { provide: SiteApi, useValue: { get: () => of({ modules: ['contact'] }) } },
      { provide: ContactApi, useValue: api },
      { provide: CONTACT_ATTACHMENTS, useValue: settings },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
    ],
  });
  await useLanguage();
  jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  const fixture = TestBed.createComponent(ContactForm);
  const root = fixture.nativeElement as HTMLElement;
  const tick = async (ms = 0): Promise<void> => {
    await jest.advanceTimersByTimeAsync(ms);
    fixture.detectChanges();
  };

  fixture.detectChanges();
  await tick();

  return {
    api,
    root,
    tick,
    choose: async (...files) => {
      const input = find<HTMLInputElement>(root, 'input[type="file"]');

      Object.defineProperty(input, 'files', { value: files, configurable: true });
      input.dispatchEvent(new Event('change'));
      await tick();
    },
    drop: async (...files) => {
      const event = new Event('drop', { cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: { files } });
      find(root, 'bx-file-drop .drop-zone').dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      await tick();
    },
    submit: async () => {
      for (const [name, value] of Object.entries(VALID)) {
        const control = find<HTMLInputElement>(
          root,
          `input[name="${name}"], textarea[name="${name}"]`,
        );

        control.value = value;
        control.dispatchEvent(new Event('input'));
      }
      const consent = find<HTMLInputElement>(root, 'input[name="consent"]');

      consent.checked = true;
      consent.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
      await tick(4000);
    },
  };
}

afterEach(() => jest.useRealTimers());

describe('ContactForm: attachments', () => {
  it('shows no file control in the starter', async () => {
    const { root } = await render(null);

    expect(root.querySelector('input[type="file"]')).toBeNull();
  });

  it('offers the allowed types and says what the limits are', async () => {
    const { root } = await render(SETTINGS);
    const input = find<HTMLInputElement>(root, 'input[type="file"]');

    expect(input.getAttribute('accept')).toBe('.pdf,application/pdf');
    expect(input.multiple).toBe(true);
    expect(input.hidden).toBe(true);
    const button = find<HTMLButtonElement>(root, 'bx-file-drop button');
    expect(button.textContent).toContain('Choose files');
    const hint = root.querySelector(`#${button.getAttribute('aria-describedby')}`);
    expect(hint?.textContent).toContain('Allowed: PDF');
    expect(find(root, '.attachments-hint').textContent).toBe(
      'Allowed: PDF, up to 2 files of 1 KB each.',
    );
  });

  it('uploads a picked file with the form token and sends its token with the request', async () => {
    const { api, root, tick, choose, submit } = await render(SETTINGS);

    await choose(pdf());
    expect(api.uploads).toHaveLength(1);
    expect(api.uploads[0]?.token).toEqual(TOKEN);
    expect(find(root, '.attachment').getAttribute('data-state')).toBe('uploading');

    api.uploads[0]?.answer.next({ kind: 'progress', share: 0.5 });
    await tick();
    expect(find<HTMLProgressElement>(root, '.attachment-progress').value).toBe(0.5);

    api.uploads[0]?.answer.next({
      kind: 'done',
      receipt: { token: 't'.repeat(32), name: 'plan.pdf', bytes: 100 },
    });
    await tick();
    expect(find(root, '.attachment').getAttribute('data-state')).toBe('done');
    expect(find(root, '.attachment-status').textContent).toBe('Attached');

    await submit();
    expect(api.sent[0]?.attachments).toEqual(['t'.repeat(32)]);
  });

  it('keeps the send button off while an upload runs', async () => {
    const { api, root, tick, choose } = await render(SETTINGS);

    await choose(pdf());
    expect(find<HTMLButtonElement>(root, 'button[type="submit"]').disabled).toBe(true);

    api.uploads[0]?.answer.next({
      kind: 'done',
      receipt: { token: 't'.repeat(32), name: 'plan.pdf', bytes: 100 },
    });
    await tick();
    expect(find<HTMLButtonElement>(root, 'button[type="submit"]').disabled).toBe(false);
  });

  it('refuses dropped files with the same type, empty, size and count rules as picked files', async () => {
    const { api, root, tick, drop } = await render(SETTINGS);

    await drop(
      pdf('notes.txt'),
      pdf('empty.pdf', 0),
      pdf('big.pdf', 2048),
      pdf('one.pdf'),
      pdf('two.pdf'),
      pdf('three.pdf'),
    );

    expect(api.uploads.map(upload => upload.file.name)).toEqual(['one.pdf']);
    api.uploads[0]?.answer.complete();
    await tick();
    await tick();
    expect(api.uploads.map(upload => upload.file.name)).toEqual(['one.pdf', 'two.pdf']);
    const states = Array.from(root.querySelectorAll('.attachment-error'), element =>
      element.textContent?.trim(),
    );

    expect(states).toEqual([
      'Not attached: This file is not accepted.',
      'Not attached: The file is empty.',
      'Not attached: The file is too large.',
      'Not attached: There are already enough files.',
    ]);
  });

  it('shows a name as text, never as markup', async () => {
    const { root, choose } = await render(SETTINGS);

    await choose(pdf('<img src=x onerror=alert(1)>.pdf'));

    expect(find(root, '.attachment-name').textContent).toBe('<img src=x onerror=alert(1)>.pdf');
    expect(root.querySelector('.attachments img')).toBeNull();
  });

  it('keeps an origin-refused file and blocks even a direct submit until removal', async () => {
    const { api, root, tick, choose, submit } = await render(SETTINGS);
    await choose(pdf());
    api.uploads[0]?.answer.error(new ApiError(403, { code: 'origin_refused' }));
    await tick();
    expect(find(root, '.attachment-name').textContent).toBe('plan.pdf');
    expect(find(root, '.attachment-error').textContent.trim()).toBe('Not attached');
    expect(find<HTMLButtonElement>(root, 'button[type="submit"]').disabled).toBe(true);
    await submit();
    expect(api.sent).toHaveLength(0);
    find<HTMLButtonElement>(root, '.attachment-remove').click();
    await tick();
    await submit();
    expect(api.sent).toHaveLength(1);
  });

  it('turns a failed upload into a visible refusal and leaves it out of the request', async () => {
    const { api, root, tick, choose, submit } = await render(SETTINGS);

    await choose(pdf('plan.pdf'));
    api.uploads[0]?.answer.error(new ApiError(413));
    await tick();

    expect(find(root, '.attachment-error').textContent).toContain('The file is too large.');

    await submit();
    expect(api.sent[0]?.attachments).toBeUndefined();
  });

  it('says that files have to wait while a backup runs', async () => {
    const { api, root, tick, choose } = await render(SETTINGS);

    await choose(pdf('plan.pdf'));
    api.uploads[0]?.answer.error(new ApiError(503, { code: 'storage_busy', retryAfter: 60 }));
    await tick();

    expect(find(root, '.attachment-error').textContent).toContain(
      'send your message without the file',
    );
  });

  it('uploads one file at a time and skips a file removed while it waited', async () => {
    const { api, root, tick, choose } = await render(SETTINGS);

    await choose(pdf('one.pdf'), pdf('two.pdf'));
    expect(api.uploads.map(upload => upload.file.name)).toEqual(['one.pdf']);

    root.querySelectorAll<HTMLButtonElement>('.attachment-remove')[1]?.click();
    await tick();
    api.uploads[0]?.answer.complete();
    await tick();

    expect(api.uploads.map(upload => upload.file.name)).toEqual(['one.pdf']);
  });

  it('removes a file from the list', async () => {
    const { root, tick, choose } = await render(SETTINGS);

    await choose(pdf('one.pdf'), pdf('two.pdf'));
    find<HTMLButtonElement>(root, '.attachment-remove').click();
    await tick();
    expect(document.activeElement).toBe(find(root, '.attachment-remove'));
    expect(find(root, '.attachment-name').textContent).toBe('two.pdf');
    find<HTMLButtonElement>(root, '.attachment-remove').click();
    await tick();

    expect(root.querySelector('.attachment')).toBeNull();
    expect(document.activeElement).toBe(find(root, 'bx-file-drop button'));
  });

  // Issue 3012: what the visitor sees in the list is what goes out.
  it('keeps the list as it is while the form is being sent and gives it back after a failure', async () => {
    const { api, root, tick, choose, submit } = await render(SETTINGS);
    await choose(pdf('first.pdf'));
    await choose(pdf('second.pdf'));
    for (const [index, token] of ['a', 'b'].entries()) {
      api.uploads[index]?.answer.next({
        kind: 'done',
        receipt: { token: token.repeat(32), name: token, bytes: 100 },
      });
      api.uploads[index]?.answer.complete();
      await tick();
    }
    const answer = (api.sending = new Subject());
    await submit();
    expect(api.sent[0]?.attachments).toEqual(['a'.repeat(32), 'b'.repeat(32)]);
    const remove = find<HTMLButtonElement>(root, '.attachment-remove');
    expect(remove.disabled).toBe(true);
    // Also for a press that was on its way when the button went off.
    remove.disabled = false;
    remove.click();
    await tick();
    expect(root.querySelectorAll('.attachment')).toHaveLength(2);

    answer.error(new ApiError(503));
    await tick();
    find<HTMLButtonElement>(root, '.attachment-remove').click();
    await tick();
    expect(root.querySelectorAll('.attachment')).toHaveLength(1);
    api.sending = null;
    find(root, 'form').dispatchEvent(new Event('submit', { cancelable: true }));
    await tick(4000);
    expect(api.sent.at(-1)?.attachments).toEqual(['b'.repeat(32)]);
  });

  it('asks for the files again when the server no longer knows their tokens', async () => {
    const { api, root, tick, choose, submit } = await render(SETTINGS);

    await choose(pdf());
    api.uploads[0]?.answer.next({
      kind: 'done',
      receipt: { token: 't'.repeat(32), name: 'plan.pdf', bytes: 100 },
    });
    await tick();
    api.sendAnswer = new ApiError(422, {
      code: 'validation',
      violations: [{ field: 'attachments', code: 'invalid' }],
    });
    await submit();

    expect(root.querySelector('.attachment')).toBeNull();
    expect(root.textContent).toContain('The files were not attached');
    expect(root.textContent).toContain('Choose the files again and send your message again.');
  });
});

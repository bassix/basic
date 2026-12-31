import {
  type ComponentFixture,
  DeferBlockBehavior,
  DeferBlockState,
  TestBed,
} from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { Subject, firstValueFrom, of } from 'rxjs';

import { CoreTexts } from '../../testing/core-texts';
import { find } from '../../testing/dom';

import { SaveSnackbar } from './save-snackbar';
import { ToastRegion } from './toast-region';
import { ToastService } from './toast-service';

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

async function render(deferBlockBehavior = DeferBlockBehavior.Playthrough): Promise<{
  fixture: ComponentFixture<ToastRegion>;
  root: HTMLElement;
  service: ToastService;
}> {
  TestBed.configureTestingModule({
    deferBlockBehavior,
    providers: [
      provideTransloco({
        config: { availableLangs: ['en'], defaultLang: 'en' },
        loader: CoreTexts,
      }),
    ],
  });
  const fixture = TestBed.createComponent(ToastRegion);

  // the toasts appear later, so the texts have to be there before
  await firstValueFrom(TestBed.inject(TranslocoService).load('en'));
  await settle(fixture);
  document.body.append(fixture.nativeElement as HTMLElement);

  return {
    fixture,
    root: fixture.nativeElement as HTMLElement,
    service: TestBed.inject(ToastService),
  };
}

const toasts = (root: HTMLElement): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>('bx-toast'));

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  document.body.replaceChildren();
});

describe('ToastRegion', () => {
  it('is a polite live region that is in the page before the first message', async () => {
    const { root } = await render();
    const region = find(root, '.region');

    expect(region.getAttribute('role')).toBe('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(toasts(root)).toHaveLength(0);
  });

  it('shows a message that was queued before the defer chunk loaded', async () => {
    const { fixture, root, service } = await render(DeferBlockBehavior.Manual);
    const region = find(root, '.region');

    service.show('Queued first.', { duration: 5000 });
    service.show('Queued error.', { kind: 'error', duration: 0 });
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(10000);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(0);
    expect(find(root, '.region')).toBe(region);
    expect(region.getAttribute('role')).toBe('status');

    const blocks = await fixture.getDeferBlocks();
    await blocks[0]?.render(DeferBlockState.Complete);
    await settle(fixture);

    expect(toasts(root).map(toast => toast.textContent)).toEqual([
      expect.stringContaining('Queued first.'),
      expect.stringContaining('Queued error.'),
    ]);
    expect(toasts(root).map(toast => toast.getAttribute('data-kind'))).toEqual(['info', 'error']);

    jest.advanceTimersByTime(4999);
    await settle(fixture);
    expect(toasts(root)).toHaveLength(2);

    jest.advanceTimersByTime(1);
    await settle(fixture);
    expect(toasts(root).map(toast => toast.textContent)).toEqual([
      expect.stringContaining('Queued error.'),
    ]);
  });

  it('keeps queued and later messages dismissible in the live region when the chunk fails', async () => {
    const { fixture, root, service } = await render(DeferBlockBehavior.Manual);
    const region = find(root, '.region');
    const errorId = service.show('Queued error.', { kind: 'error' });
    fixture.detectChanges();
    const blocks = await fixture.getDeferBlocks();
    await blocks[0]?.render(DeferBlockState.Error);
    await settle(fixture);

    service.show('Later success.', { kind: 'success' });
    await settle(fixture);
    const messages = () => [...region.querySelectorAll<HTMLElement>('.fallback')];
    expect(messages().map(toast => toast.textContent)).toEqual([
      expect.stringContaining('Queued error.'),
      expect.stringContaining('Later success.'),
    ]);
    expect(messages().map(toast => toast.dataset['kind'])).toEqual(['error', 'success']);
    expect(find(root, '[role="status"]')).toBe(region);
    expect(toasts(root)).toHaveLength(0);
    jest.advanceTimersByTime(60000);
    await settle(fixture);
    expect(messages()).toHaveLength(2);

    const dismiss = jest.spyOn(service, 'dismiss');
    find<HTMLButtonElement>(messages()[0] ?? root, 'button[aria-label="Dismiss message"]').click();
    await settle(fixture);
    expect(dismiss).toHaveBeenCalledWith(errorId);
    expect(messages()).toHaveLength(1);
    expect(messages()[0]?.textContent).toContain('Later success.');
  });

  it('loads save feedback only for the first snackbar and keeps handling subsequent saves', async () => {
    jest.useRealTimers();
    const snackbar = {
      open: jest.fn(() => {
        const dismissed = new Subject<void>();

        return {
          onAction: () => of(),
          afterDismissed: () => dismissed,
          dismiss: () => dismissed.next(),
        };
      }),
      dismiss: jest.fn(),
    };
    // Register the deferred module before overriding its Material provider.
    TestBed.configureTestingModule({ imports: [SaveSnackbar] });
    TestBed.overrideProvider(MatSnackBar, { useValue: snackbar });
    const { fixture, root, service } = await render();

    expect(root.querySelector('bx-save-snackbar')).toBeNull();
    service.show('An ordinary message.');
    await settle(fixture);
    expect(root.querySelector('bx-save-snackbar')).toBeNull();

    const id = service.show('Saved', { kind: 'success', snackbar: true });
    await settle(fixture);
    expect(root.querySelector('bx-save-snackbar')).not.toBeNull();
    expect(snackbar.open).toHaveBeenCalledWith('Saved', 'Dismiss message', expect.any(Object));
    expect(toasts(root)).toHaveLength(1);
    expect(toasts(root)[0]?.textContent).toContain('An ordinary message.');

    service.dismiss(id);
    await settle(fixture);
    service.show('Saved again', { kind: 'success', snackbar: true });
    await settle(fixture);
    expect(snackbar.open).toHaveBeenCalledTimes(2);
    expect(snackbar.open).toHaveBeenLastCalledWith(
      'Saved again',
      'Dismiss message',
      expect.any(Object),
    );
  });

  it('lifts the toasts by the space a form keeps for its sticky action bar', async () => {
    const { fixture, root, service } = await render();

    expect(root.style.getPropertyValue('--bx-toast-lift')).toBe('0px');

    service.setClearance(72.4);
    await settle(fixture);
    expect(root.style.getPropertyValue('--bx-toast-lift')).toBe('73px');

    service.setClearance(-5);
    await settle(fixture);
    expect(root.style.getPropertyValue('--bx-toast-lift')).toBe('0px');
  });

  it('adds a message to the same live region element, not to a new one', async () => {
    const { fixture, root, service } = await render();
    const region = find(root, '.region');

    service.show('Your message was sent.', { kind: 'success' });
    await settle(fixture);

    expect(find(root, '.region')).toBe(region);
    expect(region.contains(find(root, 'bx-toast'))).toBe(true);
    expect(toasts(root)[0]?.textContent).toContain('Your message was sent.');

    service.toasts().forEach(toast => service.dismiss(toast.id));
    await settle(fixture);
    expect(toasts(root)).toHaveLength(0);
    service.show('Another message.', { duration: 0 });
    await settle(fixture);
    expect(find(root, '.region')).toBe(region);
    expect(toasts(root)[0]?.textContent).toContain('Another message.');
  });

  it('shows the kind as a word and an icon, besides the color', async () => {
    const { fixture, root, service } = await render();

    for (const kind of ['info', 'success', 'warning', 'error'] as const) {
      service.show(`A ${kind} message.`, { kind, duration: 0 });
    }

    await settle(fixture);

    expect(toasts(root).map(toast => toast.getAttribute('data-kind'))).toEqual([
      'info',
      'success',
      'warning',
      'error',
    ]);
    expect(toasts(root).map(toast => toast.querySelector('strong')?.textContent)).toEqual([
      'Information',
      'Success',
      'Warning',
      'Error',
    ]);
    expect(toasts(root).every(toast => toast.querySelector('bx-icon svg') !== null)).toBe(true);
    expect(
      toasts(root).every(
        toast => toast.querySelector('bx-icon svg')?.getAttribute('aria-hidden') === 'true',
      ),
    ).toBe(true);
  });

  it('never moves focus', async () => {
    const { fixture, root, service } = await render();
    const outside = document.createElement('button');

    document.body.append(outside);
    outside.focus();
    service.show('Saved', { kind: 'success' });
    await settle(fixture);

    expect(toasts(root)).toHaveLength(1);
    expect(document.activeElement).toBe(outside);
  });

  it('dismisses itself after the reading time of the message', async () => {
    const { fixture, root, service } = await render();

    service.show('Your message was sent.');
    await settle(fixture);

    jest.advanceTimersByTime(6599);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(1);

    jest.advanceTimersByTime(1);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(0);
  });

  it('closes a success after five seconds and keeps an error, both by default', async () => {
    const { fixture, root, service } = await render();

    service.show('All changes of the operator data were saved.', { kind: 'success' });
    service.show('Saving failed.', { kind: 'error' });
    await settle(fixture);
    jest.advanceTimersByTime(5000);
    await settle(fixture);

    expect(toasts(root).map(toast => toast.getAttribute('data-kind'))).toEqual(['error']);
  });

  it('keeps a toast with duration 0 until the visitor dismisses it', async () => {
    const { fixture, root, service } = await render();

    service.show('Failed', { kind: 'error', duration: 0 });
    await settle(fixture);
    jest.advanceTimersByTime(600000);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(1);

    find<HTMLButtonElement>(root, 'button.dismiss').click();
    await settle(fixture);

    expect(toasts(root)).toHaveLength(0);
  });

  it('runs an action through its keyboard-reachable button, holds focus time and dismisses after the click', async () => {
    const { fixture, root, service } = await render();
    const run = jest.fn();
    service.show('Marked as done.', {
      kind: 'success',
      duration: 8000,
      action: { label: 'Undo', run },
    });
    await settle(fixture);
    const button = find<HTMLButtonElement>(root, 'button.action');
    expect(button.textContent).toBe('Undo');
    expect(button.tabIndex).toBe(0);
    expect(button.nextElementSibling?.getAttribute('aria-label')).toBe('Dismiss message');
    button.focus();
    jest.advanceTimersByTime(60000);
    await settle(fixture);
    expect(toasts(root)).toHaveLength(1);
    button.click();
    await settle(fixture);
    expect(run).toHaveBeenCalledTimes(1);
    expect(toasts(root)).toHaveLength(0);
  });

  it('names the dismiss button', async () => {
    const { fixture, root, service } = await render();

    service.show('Failed', { duration: 0 });
    await settle(fixture);

    expect(find(root, 'button.dismiss').getAttribute('aria-label')).toBe('Dismiss message');
  });

  it('pauses while the pointer is on the toast and continues with the time that is left', async () => {
    const { fixture, root, service } = await render();

    service.show('Saved', { duration: 5000 });
    await settle(fixture);
    const toast = find(root, 'bx-toast');

    jest.advanceTimersByTime(3000);
    toast.dispatchEvent(new MouseEvent('mouseenter'));
    jest.advanceTimersByTime(60000);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(1);

    toast.dispatchEvent(new MouseEvent('mouseleave'));
    jest.advanceTimersByTime(1999);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(1);

    jest.advanceTimersByTime(1);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(0);
  });

  it('pauses while focus is inside the toast and waits for the pointer, too', async () => {
    const { fixture, root, service } = await render();

    service.show('Saved', { duration: 5000 });
    await settle(fixture);
    const toast = find(root, 'bx-toast');

    toast.dispatchEvent(new MouseEvent('mouseenter'));
    toast.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    toast.dispatchEvent(new MouseEvent('mouseleave'));
    jest.advanceTimersByTime(60000);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(1);

    toast.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    jest.advanceTimersByTime(5000);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(0);
  });

  it('expires an action toast after eight seconds without running the action', async () => {
    const { fixture, root, service } = await render();
    const run = jest.fn();

    service.show('Moved to trash', {
      kind: 'success',
      duration: 8000,
      action: { label: 'Undo', run },
    });
    await settle(fixture);

    jest.advanceTimersByTime(7999);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(1);

    jest.advanceTimersByTime(1);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('accumulates the pause time of an action toast over repeated hover and focus cycles', async () => {
    const { fixture, root, service } = await render();
    const run = jest.fn();

    service.show('Moved to trash', {
      kind: 'success',
      duration: 8000,
      action: { label: 'Undo', run },
    });
    await settle(fixture);
    const toast = find(root, 'bx-toast');

    jest.advanceTimersByTime(2000);
    toast.dispatchEvent(new MouseEvent('mouseenter'));
    jest.advanceTimersByTime(30000);
    toast.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    toast.dispatchEvent(new MouseEvent('mouseleave'));
    jest.advanceTimersByTime(30000);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(1);

    toast.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    jest.advanceTimersByTime(2500);
    toast.dispatchEvent(new MouseEvent('mouseenter'));
    jest.advanceTimersByTime(30000);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(1);

    toast.dispatchEvent(new MouseEvent('mouseleave'));
    jest.advanceTimersByTime(3499);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(1);

    jest.advanceTimersByTime(1);
    await settle(fixture);

    expect(toasts(root)).toHaveLength(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('times every toast on its own', async () => {
    const { fixture, root, service } = await render();

    service.show('First', { duration: 2000 });
    service.show('Second', { duration: 4000 });
    await settle(fixture);
    jest.advanceTimersByTime(2000);
    await settle(fixture);

    expect(toasts(root).map(toast => toast.textContent)).toEqual([
      expect.stringContaining('Second'),
    ]);
  });
});

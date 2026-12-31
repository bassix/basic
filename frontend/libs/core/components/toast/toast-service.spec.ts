import { TestBed } from '@angular/core/testing';

import { SUCCESS_DURATION, ToastService, durationOf, readingTime } from './toast-service';

describe('readingTime', () => {
  it('is five seconds plus 400 ms per word', () => {
    expect(readingTime('Saved')).toBe(5400);
    expect(readingTime('Your message was sent.')).toBe(5000 + 4 * 400);
    expect(readingTime('  spaces   around   words  ')).toBe(5000 + 3 * 400);
  });

  it('gives a longer message more time', () => {
    const long = Array.from({ length: 30 }, () => 'word').join(' ');

    expect(readingTime(long)).toBeGreaterThan(readingTime('Saved'));
    expect(readingTime(long)).toBe(5000 + 30 * 400);
  });
});

describe('durationOf', () => {
  it('closes a success after at most five seconds, keeps an error and gives the others their reading time', () => {
    const long = Array.from({ length: 30 }, () => 'word').join(' ');

    expect(SUCCESS_DURATION).toBeLessThanOrEqual(5000);
    expect(durationOf('success', long)).toBe(SUCCESS_DURATION);
    expect(durationOf('error', 'Saving failed.')).toBe(0);
    expect(durationOf('info', long)).toBe(readingTime(long));
    expect(durationOf('warning', 'Almost full.')).toBe(readingTime('Almost full.'));
  });
});

describe('ToastService', () => {
  it('starts without toasts', () => {
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
  });

  it('shows a message with the kind info and its reading time by default', () => {
    const service = TestBed.inject(ToastService);

    service.show('Your message was sent.');

    expect(service.toasts()).toEqual([
      { id: 1, message: 'Your message was sent.', kind: 'info', duration: 6600 },
    ]);
  });

  it('gives a success its short fixed time and an error no end by default', () => {
    const service = TestBed.inject(ToastService);

    service.show('All changes of the operator data were saved.', { kind: 'success' });
    service.show('Failed', { kind: 'error' });

    expect(service.toasts().map(toast => [toast.kind, toast.duration])).toEqual([
      ['success', SUCCESS_DURATION],
      ['error', 0],
    ]);
  });

  it('takes the kind and an own duration, where 0 keeps the toast until it is dismissed', () => {
    const service = TestBed.inject(ToastService);

    service.show('Sent', { kind: 'success', duration: 1000 });
    service.show('Failed', { kind: 'error', duration: 0 });

    expect(service.toasts().map(toast => [toast.kind, toast.duration])).toEqual([
      ['success', 1000],
      ['error', 0],
    ]);
  });

  it('keeps the order and gives every toast its own id', () => {
    const service = TestBed.inject(ToastService);
    const ids = [service.show('One'), service.show('Two'), service.show('Three')];

    expect(new Set(ids).size).toBe(3);
    expect(service.toasts().map(toast => toast.message)).toEqual(['One', 'Two', 'Three']);
  });

  it('dismisses one toast by id and ignores an unknown id', () => {
    const service = TestBed.inject(ToastService);
    const [first, second] = [service.show('One'), service.show('Two')];

    service.dismiss(first);
    service.dismiss(999);

    expect(service.toasts().map(toast => toast.id)).toEqual([second]);
  });

  it('shows a snackbar with the requested duration and no action', () => {
    const service = TestBed.inject(ToastService);
    const id = service.show('Saved', { kind: 'success', snackbar: true, duration: 8000 });

    expect(service.toasts()).toStrictEqual([
      { id, message: 'Saved', kind: 'success', duration: 8000, snackbar: true },
    ]);
  });

  it('keeps the action of an undo toast instead of the snackbar flag, without running it', () => {
    const service = TestBed.inject(ToastService);
    const run = jest.fn();
    const action = { label: 'Undo', run };
    const id = service.show('Moved to trash', {
      action,
      snackbar: true,
      kind: 'success',
      duration: 8000,
    });

    expect(service.toasts()).toStrictEqual([
      { action, id, message: 'Moved to trash', kind: 'success', duration: 8000 },
    ]);
    expect(service.toasts()[0]?.action).toBe(action);
    expect(run).not.toHaveBeenCalled();

    const second = service.show('Saved');
    service.dismiss(id);

    expect(service.toasts().map(toast => toast.id)).toEqual([second]);
    expect(service.toasts().map(toast => toast.message)).toEqual(['Saved']);
    expect(run).not.toHaveBeenCalled();
  });
});

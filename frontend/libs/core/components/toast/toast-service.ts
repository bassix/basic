import { Injectable, signal } from '@angular/core';

export interface ToastAction {
  readonly label: string;
  readonly run: () => void | Promise<void>;
}

export type ToastKind = 'info' | 'success' | 'warning' | 'error';

export interface Toast {
  readonly action?: ToastAction;
  readonly snackbar?: boolean;
  readonly id: number;
  readonly message: string;
  readonly kind: ToastKind;
  /** Milliseconds until the toast dismisses itself; 0 keeps it until the visitor dismisses it. */
  readonly duration: number;
}

export interface ToastOptions {
  /** Save feedback uses Material's snackbar above the form's action bar. */
  readonly action?: ToastAction;
  readonly snackbar?: boolean;
  readonly kind?: ToastKind;
  /** Milliseconds, 0 keeps the toast until it is dismissed; leave out for the duration of its kind (`durationOf`). */
  readonly duration?: number;
}

const BASE = 5000;
const PER_WORD = 400;

/** A success message closes after a short, fixed time: it confirms what the person already sees (issue 455). */
export const SUCCESS_DURATION = 5000;

/** Time to read a message: five seconds plus 400 ms per word, so a long message stays longer. */
export function readingTime(message: string): number {
  const words = message.trim().split(/\s+/).filter(Boolean).length;

  return BASE + words * PER_WORD;
}

/** How long a toast stays by default: an error until it is dismissed, a success five seconds, the others to be read. */
export function durationOf(kind: ToastKind, message: string): number {
  return kind === 'error' ? 0 : kind === 'success' ? SUCCESS_DURATION : readingTime(message);
}

/**
 * Shows short messages that do not need an answer ("Saved", "Message sent"). The messages appear in the toast region
 * (`bx-toast-region`) of the page shell, which is a live region: a screen reader announces them politely and focus
 * stays where it is. Pass the message already translated.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly items = signal<readonly Toast[]>([]);
  private readonly lift = signal(0);
  private nextId = 1;

  /** The toasts that are shown, oldest first. */
  public readonly toasts = this.items.asReadonly();

  /**
   * Pixels the toast region keeps free above the bottom of the viewport, so no toast covers a form's sticky action
   * bar (issue 462); `ToastClearance` on the bar measures it, 0 without a bar.
   */
  public readonly clearance = this.lift.asReadonly();

  /** Shows a message and returns its id for `dismiss`. */
  public show(message: string, options: ToastOptions = {}): number {
    const id = this.nextId++;
    const kind = options.kind ?? 'info';
    const toast: Toast = {
      ...(options.action ? { action: options.action } : {}),
      ...(options.snackbar && !options.action ? { snackbar: true } : {}),
      id,
      message,
      kind,
      duration: options.duration ?? durationOf(kind, message),
    };

    this.items.update(items => [...items, toast]);

    return id;
  }

  public dismiss(id: number): void {
    this.items.update(items => items.filter(toast => toast.id !== id));
  }

  public setClearance(pixels: number): void {
    this.lift.set(Math.max(0, Math.ceil(pixels)));
  }
}

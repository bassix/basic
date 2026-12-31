import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslocoService } from '@jsverse/transloco';
import { Subject, of } from 'rxjs';
import { compile } from 'sass';

import { SaveSnackbar } from './save-snackbar';
import { ToastService } from './toast-service';

describe('SaveSnackbar', () => {
  it.each([false, true])(
    'keeps one Material container, including a third save during exit: %s',
    async third => {
      TestBed.configureTestingModule({
        imports: [SaveSnackbar],
        providers: [
          { provide: TranslocoService, useValue: { translate: () => 'Dismiss message' } },
        ],
      });
      const fixture = TestBed.createComponent(SaveSnackbar);
      const service = TestBed.inject(ToastService);
      const snackbar = fixture.debugElement.injector.get(MatSnackBar);
      const open = snackbar.open.bind(snackbar);
      const opened = jest.spyOn(snackbar, 'open').mockImplementation((...args) => {
        expect(document.querySelectorAll('.bx-save-snackbar')).toHaveLength(0);

        return open(...args);
      });

      try {
        service.show('Draft saved', { snackbar: true, duration: 0 });
        fixture.detectChanges();
        await fixture.whenStable();
        const previous = document.querySelector('.bx-save-snackbar');

        expect(previous?.textContent).toContain('Draft saved');
        service.show('Published', { snackbar: true, duration: 0 });
        fixture.detectChanges();
        await fixture.whenStable();
        expect(opened).toHaveBeenCalledTimes(1);
        expect(document.querySelectorAll('.bx-save-snackbar')).toHaveLength(1);
        expect(previous?.hasAttribute('mat-exit')).toBe(true);

        if (third) {
          // A further save during the exit animation must replace the pending confirmation.
          service.show('Saved again', { snackbar: true, duration: 0 });
          fixture.detectChanges();
          await fixture.whenStable();
          expect(opened).toHaveBeenCalledTimes(1);
        }
        const exited = new Event('animationend');

        Object.defineProperty(exited, 'animationName', { value: '_mat-snack-bar-exit' });
        previous?.dispatchEvent(exited);
        await fixture.whenStable();
        fixture.detectChanges();
        expect(previous?.isConnected).toBe(false);
        expect(opened).toHaveBeenCalledTimes(2);
        expect(document.querySelectorAll('.bx-save-snackbar')).toHaveLength(1);
        const latest = third ? 'Saved again' : 'Published';

        expect(document.querySelector('.bx-save-snackbar')?.textContent).toContain(latest);
        expect(service.toasts().map(toast => toast.message)).toEqual([latest]);
      } finally {
        fixture.destroy();
      }
    },
  );

  it('shows save feedback centred at the bottom at one offset, whatever the clearance of the page', async () => {
    {
      const dismissed = new Subject<void>();
      const ref = { onAction: () => of(), afterDismissed: () => dismissed, dismiss: jest.fn() };
      const snackbar = { open: jest.fn(() => ref), dismiss: jest.fn() };

      TestBed.configureTestingModule({
        imports: [SaveSnackbar],
        providers: [
          { provide: TranslocoService, useValue: { translate: () => 'Dismiss message' } },
        ],
      });
      TestBed.overrideProvider(MatSnackBar, { useValue: snackbar });
      const fixture = TestBed.createComponent(SaveSnackbar);
      const service = TestBed.inject(ToastService);

      service.show('Saved', { kind: 'success', snackbar: true });
      service.setClearance(80);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(snackbar.open).toHaveBeenCalledWith('Saved', 'Dismiss message', {
        duration: 5000,
        horizontalPosition: 'center',
        verticalPosition: 'bottom',
        panelClass: 'bx-save-snackbar',
      });
      // the offset is a constant of the stylesheet: no measured lift is written (the page jumped)
      expect(document.documentElement.style.getPropertyValue('--bx-snackbar-lift')).toBe('');
      service.setClearance(120);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(document.documentElement.style.getPropertyValue('--bx-snackbar-lift')).toBe('');
      expect(snackbar.open).toHaveBeenCalledTimes(1);
      dismissed.next();
      expect(service.toasts()).toEqual([]);
      fixture.destroy();
      expect(snackbar.dismiss).toHaveBeenCalled();
      expect(document.documentElement.style.getPropertyValue('--bx-snackbar-lift')).toBe('');
    }
  });

  it('lets clicks through the lifted overlay while keeping the snackbar interactive', async () => {
    {
      // jsdom has no layout/hit testing; exercise the real Material DOM and styles that govern the pane's hit area.
      const styles = document.createElement('style');

      styles.textContent =
        readFileSync(
          join(__dirname, '../../../../node_modules/@angular/cdk/overlay-prebuilt.css'),
          'utf8',
        ) + compile(join(__dirname, '../../basics/_save-snackbar.scss')).css;
      TestBed.configureTestingModule({
        imports: [SaveSnackbar],
        providers: [
          { provide: TranslocoService, useValue: { translate: () => 'Dismiss message' } },
        ],
      });
      const fixture = TestBed.createComponent(SaveSnackbar);
      const service = TestBed.inject(ToastService);

      try {
        service.setClearance(80);
        service.show('Saved', { snackbar: true, duration: 0 });
        fixture.detectChanges();
        await fixture.whenStable();
        document.head.append(styles);
        const container = document.querySelector<HTMLElement>('.bx-save-snackbar');
        const pane = container?.closest('.cdk-overlay-pane');

        if (container === null || pane === null || pane === undefined) {
          throw new Error('Material did not attach the save snackbar to an overlay pane');
        }

        expect(getComputedStyle(pane).pointerEvents).toBe('none');
        expect(getComputedStyle(container).pointerEvents).toBe('auto');
        const dismiss = container.querySelector('button');

        if (dismiss === null) {
          throw new Error('The snackbar has no dismiss button');
        }

        expect(getComputedStyle(dismiss).pointerEvents).toBe('auto');
        const otherPane = document.createElement('div');

        otherPane.className = 'cdk-overlay-pane';
        document.body.append(otherPane);
        expect(getComputedStyle(otherPane).pointerEvents).toBe('auto');
        otherPane.remove();
      } finally {
        fixture.destroy();
        styles.remove();
      }
    }
  });
});

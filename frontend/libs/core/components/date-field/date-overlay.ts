import { OverlayContainer } from '@angular/cdk/overlay';
import { ElementRef, Injectable, inject } from '@angular/core';

/** Keep the CDK native popover inside a surrounding modal so its calendar remains interactive. */
@Injectable()
export class DateOverlayContainer extends OverlayContainer {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected override _createContainer(): void {
    super._createContainer();
    const dialog = this.host.nativeElement.closest('dialog');
    if (dialog && this._containerElement) dialog.appendChild(this._containerElement);
  }
}

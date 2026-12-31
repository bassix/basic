import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';

import { Button } from '../button/button';
import { UniqueId } from '../form-field/unique-id';
import { preventLiveDefault } from '../prevent-live-default';

/** Picker and progressive file drop only: the parent owns validation and uploads. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Button],
  selector: 'bx-file-drop',
  styleUrl: './file-drop.scss',
  templateUrl: './file-drop.html',
})
export class FileDrop {
  public readonly size = input<'md' | 'lg'>('md');
  public readonly chooseLabel = input.required<string>();
  public readonly dropLabel = input.required<string>();
  public readonly dropActiveLabel = input.required<string>();
  public readonly accept = input('');
  public readonly multiple = input(true);
  public readonly disabled = input(false);
  public readonly filesChosen = output<readonly File[]>();
  public readonly externalTrigger = input(false);
  public readonly hintId = inject(UniqueId).next('bx-file-drop-hint');
  protected readonly dragging = signal(false);
  protected readonly active = computed(() => this.dragging() && !this.disabled());
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly picker = viewChild.required<ElementRef<HTMLInputElement>>('picker');

  public choose(): void {
    if (!this.disabled()) this.picker().nativeElement.click();
  }

  public focus(): void {
    this.host.nativeElement.querySelector('button')?.focus();
  }

  protected pick(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.emit(Array.from(input.files ?? []));
    input.value = '';
    this.focus();
  }

  protected over(event: DragEvent): void {
    preventLiveDefault(event);
    this.dragging.set(Array.from(event.dataTransfer?.types ?? []).includes('Files'));
  }

  protected leave(event: DragEvent): void {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
      this.dragging.set(false);
  }

  protected drop(event: DragEvent): void {
    preventLiveDefault(event);
    this.dragging.set(false);
    this.emit(Array.from(event.dataTransfer?.files ?? []));
  }

  private emit(files: readonly File[]): void {
    if (!this.disabled() && files.length > 0) this.filesChosen.emit(files);
  }
}

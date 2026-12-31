import { TestBed } from '@angular/core/testing';

import { find } from '../../testing/dom';

import { DragHandle } from './drag-handle';

it('names a native pointer-only button, renders the shared icon and forwards disabled', () => {
  const fixture = TestBed.createComponent(DragHandle);
  fixture.componentRef.setInput('label', 'Drag <folder>');
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = find<HTMLButtonElement>(root, 'button');
  expect(button.type).toBe('button');
  expect(button.tabIndex).toBe(-1);
  expect(button.getAttribute('aria-label')).toBe('Drag <folder>');
  expect(root.querySelector('folder')).toBeNull();
  expect(button.disabled).toBe(false);
  expect(find(root, 'bx-icon').getAttribute('name')).toBe('drag_indicator');
  expect(find(root, 'svg').getAttribute('aria-hidden')).toBe('true');
  fixture.componentRef.setInput('disabled', true);
  fixture.detectChanges();
  expect(button.disabled).toBe(true);
});

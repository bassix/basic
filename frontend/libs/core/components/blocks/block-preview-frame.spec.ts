import { TestBed } from '@angular/core/testing';

import { BlockPreviewFrame, PREVIEW_WIDTHS } from './block-preview-frame';

describe('BlockPreviewFrame', () => {
  it('keeps exact-width modes and defaults to desktop', () => {
    const fixture = TestBed.createComponent(BlockPreviewFrame);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.getAttribute('data-width')).toBe('1440');
    for (const width of PREVIEW_WIDTHS) {
      fixture.componentRef.setInput('width', width);
      fixture.detectChanges();
      expect(root.getAttribute('data-width')).toBe(String(width));
    }
  });

  it('accepts available width without choosing a fixed phone canvas', () => {
    const fixture = TestBed.createComponent(BlockPreviewFrame);
    fixture.componentRef.setInput('width', 'available');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.getAttribute('data-width')).toBe('available');
    expect(root.querySelectorAll('.stage > .frame > .canvas')).toHaveLength(1);
  });
});

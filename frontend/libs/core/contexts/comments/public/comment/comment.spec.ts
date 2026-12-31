import { TestBed } from '@angular/core/testing';

import { provideCoreTexts, useLanguage } from '../../../../testing/texts';

import { Comment } from './comment';

describe('Comment', () => {
  it('renders hostile and long text inertly and grants the team badge only by kind', async () => {
    TestBed.configureTestingModule({ providers: [provideCoreTexts()] });
    await useLanguage();
    const fixture = TestBed.createComponent(Comment);
    const row = {
      id: 'public',
      name: '李'.repeat(100),
      kind: 'guest' as const,
      createdAt: '2026-12-01T10:00:00Z',
      edited: false,
      message: `<script>alert(1)</script>\nhttps://example.invalid/${'x'.repeat(2000)}`,
      replies: [],
    };
    fixture.componentRef.setInput('comment', row);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.message')?.textContent).toBe(row.message);
    expect(root.querySelector('.name')?.textContent).toBe(row.name);
    expect(root.querySelector('script, a, bx-badge')).toBeNull();
    fixture.componentRef.setInput('comment', { ...row, kind: 'team', edited: true });
    fixture.detectChanges();
    expect(root.querySelector('bx-badge')?.textContent?.trim()).toBe('Team');
    expect(root.querySelector('.edited')?.textContent).toContain('Edited by the team');
    expect(root.querySelector('time')?.getAttribute('datetime')).toBe(row.createdAt);
  });
});

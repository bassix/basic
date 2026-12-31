import { ChangeDetectionStrategy, Component, type TemplateRef, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { AdminPageLabel } from './admin-page-label';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  template: '<ng-template #actions>Actions</ng-template>',
})
class ActionsHost {
  public readonly actions = viewChild.required<TemplateRef<unknown>>('actions');
}

describe('AdminPageLabel', () => {
  it('keeps the existing title initial, set and cleared states', () => {
    const label = new AdminPageLabel();

    expect(label.value()).toBeNull();

    label.set('Question about the offer');
    expect(label.value()).toBe('Question about the offer');

    label.set(null);
    expect(label.value()).toBeNull();
  });

  it('sets, replaces and clears a badge independently of the meta line', () => {
    const label = new AdminPageLabel();
    expect(label.status()).toBeNull();
    label.setMeta('Today');
    label.setStatus({ tone: 'info', label: 'Scheduled' });
    expect(label.status()).toEqual({ tone: 'info', label: 'Scheduled' });
    label.setStatus({ tone: 'success', label: 'Live' });
    expect(label.status()?.label).toBe('Live');
    label.setStatus(null);
    expect(label.status()).toBeNull();
    expect(label.meta()).toBe('Today');
  });

  it('starts with no meta, stores and clears it without changing the title', () => {
    const label = new AdminPageLabel();

    label.set('Question about the offer');
    expect(label.meta()).toBeNull();

    label.setMeta('Updated today');
    expect(label.meta()).toBe('Updated today');
    expect(label.value()).toBe('Question about the offer');

    label.set(null);
    expect(label.value()).toBeNull();
    expect(label.meta()).toBe('Updated today');

    label.setMeta(null);
    expect(label.meta()).toBeNull();
    expect(label.value()).toBeNull();
  });

  it('starts with no actions, stores and clears a template without changing the title', () => {
    TestBed.configureTestingModule({ imports: [ActionsHost] });
    const fixture = TestBed.createComponent(ActionsHost);
    fixture.detectChanges();
    const template = fixture.componentInstance.actions();
    const label = new AdminPageLabel();

    label.set('Question about the offer');
    expect(label.actions()).toBeNull();

    label.setActions(template);
    expect(label.actions()).toBe(template);
    expect(label.value()).toBe('Question about the offer');

    label.set(null);
    expect(label.value()).toBeNull();
    expect(label.actions()).toBe(template);

    label.setActions(null);
    expect(label.actions()).toBeNull();
    expect(label.value()).toBeNull();
  });
});

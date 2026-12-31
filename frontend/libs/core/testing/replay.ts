import { EventPhase } from '@angular/core/primitives/event-dispatch';

/** Simulate Angular replay and verify that the handler never attempts late cancellation. */
export function replay(target: Element | undefined, event: Event): void {
  if (!target) throw new Error('Missing replay target');
  Object.defineProperty(event, 'eventPhase', { value: EventPhase.REPLAY });
  const prevent = jest.spyOn(event, 'preventDefault');
  target.dispatchEvent(event);
  expect(prevent).not.toHaveBeenCalled();
}

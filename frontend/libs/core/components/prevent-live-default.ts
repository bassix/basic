import { EventPhase } from '@angular/core/primitives/event-dispatch';

// Angular replays events after browser dispatch. Cancelling then throws before the handler can finish.
export function preventLiveDefault(event: Event): void {
  if (event.eventPhase !== EventPhase.REPLAY) event.preventDefault();
}

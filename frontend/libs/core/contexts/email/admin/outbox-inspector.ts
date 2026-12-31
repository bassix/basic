import {
  InjectionToken,
  type Signal,
  type ViewContainerRef,
  type WritableSignal,
} from '@angular/core';

import { type OutboxRow } from '../api/outbox';

interface OutboxInspection {
  readonly campaign: Signal<OutboxRow | null>;
  readonly sending: Signal<'' | 'failed'>;
  readonly open: WritableSignal<boolean>;
  readonly changed: () => void;
  readonly closed: () => void;
}

interface Inspector {
  inspectionToRestore(): { entry: string; campaignId: string } | null;
  restoreInspection(): boolean;
}

/** One dialog per outbox, including when returning from a recipient link. */
export type OutboxInspector = (host: ViewContainerRef, inputs: OutboxInspection) => Inspector;
export const OUTBOX_INSPECTOR = new InjectionToken<{
  hasReturn(state: unknown): boolean;
  load(): Promise<OutboxInspector>;
}>('Outbox campaign inspector');

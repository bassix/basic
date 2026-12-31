import { inputBinding, outputBinding, twoWayBinding } from '@angular/core';
import type { OutboxInspector } from '@basic/contexts/email';

import { CampaignRecipients } from './campaign-recipients';

export const mountInspector: OutboxInspector = (host, inputs) =>
  host.createComponent(CampaignRecipients, {
    bindings: [
      inputBinding('entry', () => 'outbox'),
      inputBinding('campaignId', () => inputs.campaign()?.id ?? ''),
      inputBinding('campaignName', () => inputs.campaign()?.subject ?? ''),
      inputBinding(
        'aggregate',
        () => inputs.campaign()?.aggregate ?? { selected: 0, accepted: 0, failed: 0, skipped: 0 },
      ),
      inputBinding('sending', inputs.sending),
      twoWayBinding('open', inputs.open),
      outputBinding('changed', inputs.changed),
      outputBinding('closed', inputs.closed),
    ],
  }).instance;

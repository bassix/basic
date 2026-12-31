import { OUTBOX_INSPECTOR } from '@basic/contexts/email';

import {
  INSPECTION_STATE,
  recipientReturnState,
} from './admin/campaign-recipients/campaign-recipients-history';

export const campaignInspector = {
  provide: OUTBOX_INSPECTOR,
  useValue: {
    hasReturn: (state: unknown) =>
      recipientReturnState((state as Record<string, unknown> | null)?.[INSPECTION_STATE])?.entry ===
      'outbox',
    load: () => import('./admin/campaign-recipients/mount-inspector').then(m => m.mountInspector),
  },
};

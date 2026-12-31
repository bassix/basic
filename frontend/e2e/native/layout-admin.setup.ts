import { test } from '@playwright/test';

import { contactRequestId, outboxId } from '../helpers/layout-contact';
import { resetLimits, setBudgets, setContactMail } from '../helpers/native';

// The native intake uses a signed form token.
test.use({ trace: 'off' });

// Prepare both samples once, before parallel layout workers can race to post them. The outbox
// needs a stored intent, so delivery and the state of the Messenger consumer are immaterial.
test('prepare the admin inbox and outbox samples', async () => {
  resetLimits();
  const budgets = setBudgets({ budget_intake_per_hour: 1000, budget_mails_per_hour: 1000 });
  try {
    const settings = setContactMail({ confirmation: false, notifyOperator: true });
    try {
      await contactRequestId();
      await outboxId();
    } finally {
      setContactMail(settings);
    }
  } finally {
    setBudgets(budgets);
  }
});

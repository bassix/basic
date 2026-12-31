import { usagePrivacyText } from './usage-privacy-text';

describe('usagePrivacyText', () => {
  it('keeps headings and retention facts as clean lines', () => {
    expect(usagePrivacyText('  ## Privacy\n\n| Daily totals | Delete after `400` days. |\n')).toBe(
      'Privacy\n\nDaily totals: Delete after 400 days.',
    );
  });
});

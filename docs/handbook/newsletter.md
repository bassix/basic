# Newsletter

The newsletter module collects people who sign up with the form on the contact page and sends them campaigns by e-mail. Every person confirms their address first; only confirmed subscribers receive a campaign. You find it in the sidebar under **Newsletter**: **Subscribers**, **Lists**, **Segments**, **Campaigns** and **Settings**.

Staff with the Editorial profile can write campaigns, preview them and send tests. Everything else is for the administration, as the headings say.

Campaigns are on hold after recovery until the site operator supplies the unsubscribe list or explicitly releases sending.

## Tasks

### Find a subscriber (administration)

1. Open **Newsletter › Subscribers**.
2. Type an address in **Search by address**, or narrow the list with **Status**, **Language**, **List**, **Signed up from** and **Signed up until**.
3. Open a row to see the **Details**, the **Lists** of this person and the **Consent history**.

The tiles above the list show your subscriber numbers and the **Sign-ups this hour**. If too many sign-ups arrive in one hour, new ones are refused until the hour is over; the notice says until when.

### Add a subscriber by hand (administration)

Needed first: the sender account shows **Connection verified** ([step 4 of the Quick start](quick-start.md#step-4-set-up-the-sending-of-e-mails)). The confirmation mail is sent through it.

1. In **Newsletter › Subscribers**, choose **Add subscriber**.
2. Enter the **E-mail address** and pick the **Language** for the confirmation mail and the newsletter.
3. Tick the **Lists** the person should join.
4. Choose **Add subscriber**.

The person gets a confirmation mail and only receives the newsletter after confirming. An address that is already on the newsletter, was erased on request or keeps bouncing is refused.

### Import subscribers from a file (administration)

1. In **Newsletter › Subscribers**, choose **Import**.
2. Choose a CSV file or drop it on the field. It needs a column `email`; `name`, `locale`, `list`, `consented_at`, `source` and `evidence` are optional.
3. Under **Import as**, pick **Pending: send the confirmation mail**. Pick **Confirmed: I have proof of consent** only if you can document the consent, and describe it in the field that appears.
4. Choose **Import**.

The summary shows **Rows read**, **Subscribers created**, **Confirmation mails queued** and **Rows skipped**, with a reason for every skipped row. The file may hold up to 50,000 rows and 5 MB.

If you see a waiting time when adding or importing subscribers, wait before trying again. If you submit the form with an invalid email address or without the required proof of consent, the field error replaces the waiting time.

### Export subscribers (administration)

1. Filter the list in **Newsletter › Subscribers** the way you need it. On a phone, open **Filters** first.
2. Choose **Export CSV**.

To give one person a copy of their data, open that subscriber and choose **Download personal data**. The other places that can hold the person are in [Personal data: access and deletion](personal-data.md).

### Change list memberships (administration)

For one person, open the subscriber, tick or untick the lists and choose **Save lists**.

For many people at once:

1. Tick the rows, or use **Select all on this page**. If more people match the filter, you can also select all of them.
2. Choose **Add to list …** or **Remove from list …** and pick the list.
3. When you add people, confirm that you have their consent with the checkbox. Then choose **Add to list** or **Remove from list**.

### Create lists and segments (administration)

A list groups subscribers, for example by topic. Public lists appear on the sign-up form and in each subscriber's own newsletter settings. You fill private lists yourself.

1. Open **Newsletter › Lists** and choose **New list**.
2. Enter a **Key** (lowercase letters, digits and hyphens; the import and export use it) and at least one name under **Name per language**.
3. Tick **Offer this list on the sign-up form and in the subscriber's newsletter settings** for a public list.
4. Choose **Save list**.

A segment is a saved filter over confirmed subscribers by list, language, source and sign-up dates. Open **Newsletter › Segments**, choose **New segment**, set the filter and choose **Save segment**.

### Write a campaign

1. Open **Newsletter › Campaigns** and choose **New campaign**.
2. Give it a **Campaign name**. Only your team sees it.
3. Under **Languages**, choose a language and fill in **Subject**, **Inbox preview text** (optional) and **Message**. The default language always needs a text; other languages fall back to it.
4. Choose **Save**. Use **Preview** to see the mail on a phone or desktop, light or dark, with or without a name.

The help under **Message** explains the formatting. Write `{{name}}` to insert the stored name, or `{{name|dear reader}}` to use a fallback when no name is stored. Images come only from the media library through **Insert image**, and they must be released there first (see [Media](media.md)).

### Send a test

1. Save the campaign.
2. Choose **Send test**, tick up to five internal addresses and choose **Send test**.

Tests go only to the internal recipients from the website owner details, never to subscribers. If none are set, the dialog says so. The administration gets **Open Website owner** there; with the profile Editorial, ask the administration to enter an address. A campaign needs a test of its saved text before it can be sent.

### Send or schedule a campaign (administration)

Needed first: at least one subscriber has the status **Confirmed**. The sender account shows **Connection verified** ([step 4 of the Quick start](quick-start.md#step-4-set-up-the-sending-of-e-mails)), and **Internal recipients** holds an address for the test ([step 3](quick-start.md#step-3-enter-the-site-name-and-the-website-owner)).

1. Under **Recipients** in the campaign, tick the lists that should receive it, or none for every confirmed subscriber. You can **Narrow by segment**. Save.
2. Choose **Send or schedule**.
3. Under **When**, pick **Now** or **Later** and set the date and time in the site's time zone.
4. Check the number of recipients and the estimated duration, then confirm with **Send to … subscribers**.

The text is frozen when you schedule. People who unsubscribe before their mail goes out do not receive it.

### Pause, resume or cancel sending (administration)

While a campaign is sending, choose **Pause**. **Resume** continues where it stopped, and nobody gets the mail twice. **Cancel campaign** stops all mails that are still waiting; mails already sent cannot be recalled.

### Check failed mails (administration)

In a sent or sending campaign, open **View recipients** or **Show failed mails**. There you can choose **Retry failed mails in this campaign**.

## States and what they mean

Subscribers:

- **Pending**: signed up, has not confirmed yet. Gets no campaigns.
- **Confirmed**: receives campaigns.
- **Unsubscribed**: left the newsletter. Only the person can sign up again on the website.
- **Undeliverable**: mail to this address failed for good.
- **Blocked**: you blocked the address. It never receives the newsletter again, even after a new sign-up.
- **Trash**: moved to the trash. No newsletter mail goes out and the confirmation link stops working.

Campaigns:

- **Draft**: being written. Saving a scheduled campaign turns it back into a draft.
- **Scheduled**: waits for its send time.
- **Sending**: mails are going out.
- **Paused**: stopped for now. The note on the campaign gives the reason, for example a pause under **E-mail › Settings** or too many bounces.
- **Sent** and **Cancelled**: finished. These campaigns can no longer be changed, but you can **Duplicate** them.
- **Partly sent**: some mails failed.

"Sent" means the mail server accepted the mail. It does not prove that the mail reached the inbox.

## Mistakes and how to undo them

- You moved a subscriber to the trash by mistake. Open the **Trash** view, select the person and choose **Restore**. The previous status returns.
- You want to erase a person for good. Move them to the trash first, then choose **Delete permanently** there. Only a check value of the address stays, so an import cannot add them again by accident. You cannot undo this. The other places are in [Personal data: access and deletion](personal-data.md).
- You changed a scheduled campaign. Saving cancels the schedule. Send a new test and schedule it again.
- A campaign went to the wrong lists. Pause or cancel it at once. Mails already sent cannot be recalled.
- You deleted a list. The people stay subscribed, but the memberships are gone and cannot be restored. A list that a draft, scheduled or running campaign still uses cannot be deleted.

## Related settings

Only the administration sees the settings. **Newsletter › Settings** shows whether newsletter sending is ready and whether the sign-up form is visible on the website. The sign-up form is hidden while the module is off, while no sender account is ready, while sending is paused, during a bounce safety hold or when there is no public list.

Sending depends on a verified sender account and on the delivery state in [E-mail](email.md). The internal test addresses live with the website owner details in [Settings](website.md). Only the administration can change both. It also switches the module on and off under **Modules**; switching it off deletes nothing.

Back to the [handbook contents](README.md).

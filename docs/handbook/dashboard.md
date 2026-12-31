# Dashboard

The dashboard is the first page you see after signing in. It shows the key figures of your website on one screen: content by publication status, waiting requests, the state of e-mail and of the system. Almost every number is a link to the list behind it.

You find it at the top of the sidebar under **Dashboard**. The logo above the sidebar also brings you back here. Everyone who may sign in to the admin sees this page. Which tiles it shows depends on your profiles.

## Tasks

### Read the dashboard

The dashboard only shows what your account may open. An editor sees different tiles from the administration, and a tile disappears when its module is switched off. You may see these parts:

- **Content and media** has the **Content** tile with **Pages** and **Posts**, each split into **Published**, **Draft**, **Scheduled** and **Expired**, plus **Not placed** for pages that are published but have no address in the menu yet. Next to it, the **Media** tile shows **Files**, **Storage used** and **Not released**.
- **Messages** shows the **Contact requests** tile (**New** and **Read, not done**, together the tab **Open**, and **New in 7 days**), the **Outbox** tile with mails that **Failed**, and the **E-mail** tile with the state of the sender account and of the newsletter sign-up.
- **System status** tells the administration whether the **Database**, the **Mail queue** and the **Scheduled jobs** work and which **Version** runs. Scheduled jobs publish scheduled pages, send mail and clean up. **All jobs** lists each one with its last run and opens by itself when one needs attention. If it says **Not running**, or names a job under **Never ran**, **Overdue** or **Failed last time**, pass that on to technical support.
- **Recent activity** lists the latest **Content** changes, **Media uploads** and contact requests.
- **Website usage** shows visitors, page views and a chart for 7, 30 or 90 days, together with the most read page, the most frequent origin and the address most often not found. **Open statistics** leads to the details.

### Jump to a list

1. Find the number you are interested in, for example **Draft** under **Posts**.
2. Select the number.
3. The matching list opens, already filtered. On the Content tile, **Draft** opens the drafts and **Not placed** opens the pages without placement.

**Scheduled** counts items due to go live later. **Expired** counts items whose visibility period has ended. Both figures stay visible even when the count is zero.

Numbers that ask for your attention, such as **Not placed** pages or **Failed** mails, are shown as a coloured badge instead of a plain number.

### Open the latest work

1. Go to **Recent activity**.
2. Select an entry under **Content**, **Media uploads** or **Contact requests** to open it.
3. Use **Open contact requests** at the end of the card to see all requests.

### Refresh the figures

The figures are loaded when you open the page. To see the current state, reload the page in your browser. The **System status** card has its own **Refresh** button and shows the time of the last check next to **As of**.

## States and what they mean

| What you see | Meaning |
|---|---|
| **Operational** | Database and mail queue work. |
| **Degraded** | One part does not work as it should. The lines below the badge show which one. |
| **Failed** | A part of the system does not work. Tell technical support. |
| **Invalid setting** | A setting of the installation is wrong. Tell technical support. |
| **Verified** / **Not verified** / **Not used** | State of sending (SMTP) and of the copy to the mailbox (IMAP) of the sender account. |
| **Visible on the website** | The newsletter sign-up form is shown. |
| **Hidden: no ready sender account** and other texts that start with Hidden | The sign-up form is hidden, and the text says why. The other reasons are **Hidden: newsletter module off**, **Hidden: sending paused**, **Hidden: bounce safety hold** and **Hidden: no public list**. |
| **Not loaded** | One tile could not load its data. Choose **Try again** on that tile. |

The note **The counts cover the newest content only.** appears on a site with a very large amount of content. The numbers then cover the newest items, not all of them.

## Mistakes and how to undo them

- A tile is missing. Your account may not open that area, or the module is switched off under **Modules**. Ask the administration.
- The whole page says **There are no dashboard items available for your account.** Your account has no profile that shows figures here. Ask the administration to check your profiles under **Users**.
- A tile shows **Not loaded**. Choose **Try again**. If it stays, the other tiles still work; tell technical support.

Nothing on the dashboard changes data.

## Related settings

- The sender account behind the **E-mail** tile: see [E-mail](email.md).
- The requests behind the **Contact requests** tile: see [Contact](contact.md).
- Visit counting and the **Website usage** card: see [Statistics](statistics.md).
- Which modules are on: see [Modules](README.md#modules).

Back to the [handbook contents](README.md).

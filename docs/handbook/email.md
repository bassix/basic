# E-mail

E-mail lists every mail your website sends, from replies to contact requests and newsletter mails to invitations, password links and notices. Here you see whether a mail went out and send it again if needed. It also holds the mailbox the website sends from. You find it at the foot of the sidebar under **E-mail**: **Outbox**, **Delivery** and **Settings**.

The tasks in this chapter are for the administration, with one exception: [Check whether a mail went out](#check-whether-a-mail-went-out). Everyone with access to the admin can open the **Outbox**, but staff with the profile Editorial or Contact service only see the state of mails from their own area. Recipients, content and actions are for the administration, and so are **Delivery** and **Settings**. When mails have failed, the **Outbox** entry shows a badge such as "2 failed".

## Tasks

### Check whether a mail went out

1. Open **E-mail › Outbox**.
2. Choose a tab: **All**, **Problems**, **Waiting** or **Sent**. A tab **Copy not saved** appears only when copies need attention.
3. Search with **Search recipient or subject**. With the profile Editorial or Contact service the field is called **Search subject** and finds no recipients. Under **Filters** you can also narrow the list by **Type**, **Sent from** and **Sent until**.
4. Open a mail. The badge at the top shows its state. For the administration, **Delivery** lists the steps in the order they happened. With the profile Editorial or Contact service the page says instead: "Your permissions show the state of a mail only."

If something went wrong, a box at the top tells the administration the cause and the next step, for example "Check the address of the recipient."

### Send a mail again

1. Open the mail in the **Outbox**.
2. Choose **Send again** and confirm.
3. Choose **Open the new mail** to follow it.

A new mail is built from its source, so its content can differ from the first one. The earlier mail stays in the list. When the outcome of a mail is unknown, ask the recipient first so they do not get it twice. A mail whose source is deleted for good, for example a comment, cannot be sent again.

### Look at a sent mail

Open the mail and look under **Content** for the **HTML preview** and the **Plain-text preview**. **Download .eml** saves the mail as a file. Mails with a personal link, such as invitations and password resets, are never stored, so their content cannot be shown. The same goes for a notice about a comment or an assigned contact request once the comment, its author's account or the request is deleted for good: the entry stays with recipient, time and state, but subject and text are gone.

For the administration, **Technical details** shows the **Message ID**, and **Copy** puts it on the clipboard. It identifies this one mail on every mail server: give it to your mail provider or to the recipient’s, and they can find the mail in their log. It is a long string of letters and digits followed by the domain of your sender address, for example `<01a2…@your-domain.com>`. In mails from before version 3.12 it ends in `@basic.invalid`.

### Set up the sender account

1. Open **E-mail › Settings**. The section **Sender account** comes first.
2. Under **Account identity**, fill in **Account label** and **Sender name**, the name recipients see.
3. Under **Outgoing mail (SMTP)**, fill in **Server host**, **Port**, **Connection security** (TLS, STARTTLS or NONE), **Username** and **New password**. Your mail provider gives you these values.
4. Choose **Save** at the end of each section you changed.
5. Under **SMTP verification**, choose **Verify and activate SMTP**. When it works you see "SMTP verification succeeded and this account is now selected."
6. Under **Send a test message**, pick an address in **Recipient email** and choose **Send test message**.

The test addresses are the internal recipients in the website owner details, see [Settings](website.md). If the list is empty, add one there first. Leave **New password** empty later to keep the stored one.

### File a copy in your Sent folder

1. Open **E-mail › Settings** and go to the section **Incoming mail**. Fill in **Incoming mail (IMAP)** as you did for outgoing mail. Choose TLS for **Connection security** and 993 for **Port**; STARTTLS is not supported for reading mail, as the hint below **Connection security** says. Then choose **Save**.
2. Under **Verify IMAP and folders**, choose **Verify IMAP**. The folders of the mailbox then appear. That does not prove yet that copies are filed: the background worker has to run with the same PHP. If a copy is not filed, the **Outbox** names the reason.
3. Set **Sent copy** to **File through IMAP** and pick the folder in **IMAP Sent folder**.
4. Choose **Save**.

If your provider keeps copies by itself, choose **Provider copy expected** instead. **No automatic copy** files nothing.

### Pause sending

1. Open **E-mail › Settings**. Under **Sending and reply policy**, tick **Pause sending** and choose **Save**.
2. Untick it and save again to resume.

Queued mails stay in the queue while sending is paused.

### Limit how many mails go out

1. Open **E-mail › Settings** and go to the section **Sending limit**.
2. Enter a whole number for **Sent mails per hour** and choose **Save**.

The number counts every mail of the website, newsletters included. When it is reached, further mails wait in the **Outbox** and go out later. Your mail provider has a limit too, so choose a lower number.

### Check the sending domain and blocked addresses

1. Open **E-mail › Delivery**.
2. Under **Sending domain**, read SPF, DKIM, DMARC and MX: **Found**, **Missing**, **Needs attention** or **Not checked**. Choose **Check again** after your provider changed something.
3. Under **Blocked addresses**, select an address and choose **Lift block** if it should get mail again.

An address is blocked when two different mails to it come back within 7 days. The next mail to it fails, because the address is on the suppression list. The list shows an address only while somebody on the website has it (account, waiting registration, customer, subscriber) or the **Outbox** still holds a mail to it. Otherwise the entry reads **Erased address** and goes on blocking. That happens at once when the person changes the address or is deleted for good. There is nothing to tidy up: after **Lift block** mail can reach the address again.

If many newsletter mails come back, newsletter sending stops and a box offers **Resume newsletter sending**. One newsletter to an old list can be enough. Clean up the list before you resume, see [Newsletter](newsletter.md). Contact and system mail is not affected.

### When the mail server does not answer

Your website waits a few seconds for the mailbox under **Incoming mail (IMAP)** and then carries on. Mail still goes out, because sending uses the server under **Outgoing mail (SMTP)**. The website tries again without your help:

- Replies and returned mail are fetched within a minute or so once the server answers.
- A copy for the Sent folder waits. On the page of the mail, **Delivery** shows **Copy waits** with the reason. The next try comes after a minute, later ones after longer breaks of up to six hours. After three days the mail shows **Copy not saved**.

1. Choose **Verify IMAP**. If the message says that the mail server does not answer, check **Server host**, **Port** and **Connection security**.
2. If they are right, ask your mail provider about an outage.
3. Once the server answers, open each mail with **Copy not saved** and choose **Save the copy again**.

The message can also say that this website cannot open a mailbox on this server, because a function of PHP is missing there. Your account data are not the cause then, and mail still goes out. Open **Details** in the message, ask your hosting provider for what stands there and choose **Verify IMAP** again afterwards.

## States and what they mean

| Badge | Meaning |
|---|---|
| Waiting | In the queue. |
| Sending | Being handed to the mail server. |
| Sent | The mail server took it. That does not prove it reached the inbox. |
| Not sent | It failed. The page names the reason. In production, a missing recipient or a reserved domain stops only that notification. Correct the recipient in the website owner details. |
| Not confirmed | Nobody knows whether it went out. |
| Undeliverable | The recipient's server returned it later. The page says "This mail came back as undeliverable". |
| Rejected | The recipient's server refused it because of its rules. |
| Delayed | Not delivered yet. It is tried again without action. |
| Paused | Sending is paused or the sending limit is reached. |
| Cancelled | It was stopped before sending and is never sent, for example a waiting notice about a comment that was deleted for good. |
| Test mode | This installation does not deliver mail to recipients. |
| Copy not saved | The mail went out, but its copy in the Sent folder failed. |

In the settings, each connection shows **Connection verified** or **Not verified**, and **Password stored** or **No password stored**.

## Mistakes and how to undo them

- You changed the server, port, username or password. The account must be verified again: choose **Verify and activate SMTP** once more.
- Verification and test mail stay greyed out. Save your changes first.
- A copy shows **Copy not saved**. Verify IMAP and check the folder, then open the mail and choose **Save the copy again**. This sends no new mail.
- Someone else changed the account while you edited. Choose **Reload latest version**. Your draft is kept until you reload.

## Related settings

How many mails may wait in the outbox is set under **Settings › Form protection**. The public footer of every mail and the internal recipients come from the website owner details in [Settings](website.md). **Signatures by language** are in the section **Sender account**. Reply settings for contact requests are in [Contact](contact.md), newsletter sending in [Newsletter](newsletter.md).

Back to the [handbook contents](README.md).

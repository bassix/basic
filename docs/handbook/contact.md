# Contact

Contact collects the requests that visitors send through the contact form on your website. You read them, reply by e-mail, leave notes for your colleagues and mark them as done. You find it in the sidebar under **Contact**: **Contact requests** and **Settings**.

The **Contact requests** entry shows a badge such as "3 new" while requests are waiting to be opened. Staff with the profile Contact service and the administration handle contact requests. Only the administration can move requests to the trash, delete them for good and release requests held as spam. Only the administration sees the settings.

## Tasks

### Find a request

1. Open **Contact › Contact requests**.
2. Choose a tab: **Open**, **New**, **Done**, **Spam** or **Trash**. Each tab shows its count in brackets.
3. Type a name, address or word into **Search** and press Enter.
4. To narrow the list, use **Assigned to** (**Everyone**, **Me**, **Unassigned**), **Received from** and **Received until**. On a small screen these sit behind **Filters**. The numbers on the tabs then count only the requests that match.
5. **Reset filters** brings the full list back. The refresh button (**Refresh the list**) loads new arrivals.

### Read and answer a request

Needed first: the sender account shows **Connection verified** ([step 4 of the Quick start](quick-start.md#step-4-set-up-the-sending-of-e-mails)). Your reply is sent through it.

1. Open the request from the list. A new request normally opens as read. If it has an unread customer reply, it stays marked until the conversation shows that reply. If loading fails, try again. A reply that arrives during loading stays unread. If a colleague marks it as done while it loads, it stays done. If the reply is further back, the button for earlier entries indicates that a new answer is waiting.
2. Read the message and its attachments at the top of the conversation. **Details** on the side shows name, **E-mail address**, **Language** and **Received**.
3. Under **Reply**, keep **Reply by mail** selected and write your text in the **Reply** field.
4. Tick **Add the original message below the reply** if the customer should see their own message again.
5. Choose **Preview** to see the mail as it will arrive, as **HTML email** and **Plain-text email**.
6. Choose **Send reply**, or **Send and mark as done** if nothing else needs to happen.

The line above the field tells you the recipient, subject and the language of the mail. When a customer answers your reply by e-mail, their answer can show up in the conversation as **Customer reply**. The note under it reminds you that the sender address is not proof of identity. Answers by e-mail reach the conversation only once the administration has set up and verified the incoming mailbox (steps 1 and 2 of [File a copy in your Sent folder](email.md#file-a-copy-in-your-sent-folder)). Until then they stay in the mailbox.

Open the original email in the mailbox if a reply is shortened, unreadable, automatic or has no text. Files stay in the mailbox. File sizes are approximate.

The warning counts each inbox request once, even if several replies could not be matched. Choose **Show these requests**. Check the sender and original message before marking the request as read or done. If another reply arrives in the meantime, the request stays marked. Check it again. To return to the full list, choose **Reset filters**.

New replies may arrive late while the system catches up. Older replies appear at their original time, even on completed requests. You do not need to do anything. Recovery sends no email and leaves completed requests closed. If recovery fails or new replies stop arriving, tell technical support when the mailbox was last checked successfully.

### Leave an internal note

1. Open the request and choose **Internal note** under **Reply**.
2. Write the note in the **Note** field.
3. Choose **Save note**.

Only the team sees notes. They are marked **Team only** and are never sent to the customer.

### Assign a request

1. Open the request.
2. Under **Details**, pick a person in **Assigned to**, or choose **Assign to me**.

The person you pick gets a notification mail. To assign several requests to yourself at once, tick them in the list and choose **Assign to me** in the bar above the list.

### Mark as done, reopen or mark as new

1. Open the request.
2. Choose **Mark as done**. On a done request the button says **Reopen**.
3. To put a request back to unread, open the menu **More actions for this request** and choose **Mark as new**.

In the list you can tick several requests and use **Mark as done**, **Reopen** or **Mark as spam** for all of them together.

### Deal with spam

Requests held back by the spam check land in the **Spam** tab. You cannot reply to a request while it is marked as spam.

1. To mark a request as spam yourself, open **More actions for this request** and choose **Mark as spam**, then confirm. No mail goes to the customer.
2. If a real request ended up in spam, the administration opens it and chooses **Release for delivery**. It moves back to **Contact requests** as a new request and is delivered like a fresh one.

Spam requests move to the trash on their own 30 days after they arrived or were last restored.

### Move to the trash, restore and delete (administration)

1. Open the request, open **More actions for this request** and choose **Move to trash**. In the list, tick requests and use the same button.
2. To bring it back, open the **Trash** tab, open the request and choose **Restore**. It returns to the state it had before.
3. To remove it for good, choose **Delete permanently** in the trash and confirm.

When a person asks what you have stored about them or wants it deleted, follow [Personal data: access and deletion](personal-data.md). A person can be in several requests and in other lists.

### When the mail server does not answer

A notice above the list can say that the mail server does not answer. Your website then cannot reach the mailbox that receives the replies of your customers. The replies stay in the mailbox; none is lost. Your website asks again every minute and fetches them as soon as the server answers. Requests from the contact form still arrive.

1. Wait a few minutes and choose **Refresh the list**. If the notice is gone, there is nothing left to do.
2. If it is still there after an hour, open the mailbox in your mail program. If that fails too, the fault is with your mail provider.
3. If the mailbox opens there, ask the administration to check the access data under **E-mail › Settings** and to choose **Verify IMAP**.

## States and what they mean

| Badge | Meaning |
|---|---|
| New | Nobody has opened it yet. |
| Needs reply | Opened, but nobody has replied. |
| Answered | Your reply went out. |
| Customer replied | The customer wrote back. It is your turn again. |
| Reply not sent | The last reply failed. The mail outbox shows why. |
| Reply not confirmed | Nobody knows whether the last reply was sent. |
| Done | Finished. |
| Spam | Held back. No reply possible until it is released. |
| Trash | Read-only until it is restored. |

Each reply in the conversation carries its own badge: **Sending**, **Sent**, **Not sent** or **Not confirmed**. **Sent** means that the mail server took the mail.

## Mistakes and how to undo them

- You marked something as done too early. Open it and choose **Reopen**.
- You marked a real request as spam. Ask the administration to choose **Release for delivery**.
- A reply shows **Not sent**. Choose **Copy into a new reply** to get your text back, fix the cause and send again. **Open in the mail outbox** shows the reason.
- A reply shows **Not confirmed**. Check the conversation and the outbox before you send another reply, so the customer does not get it twice.
- You moved a request to the trash. Restore it from the **Trash** tab. Replies that were still waiting when it went to the trash were cancelled and stay unsent after the restore.
- **Delete permanently** cannot be undone. Mail that was already sent cannot be recalled.
- You leave the page with an unsent reply or unsaved note. The page asks first. Choose **Stay** to keep your text.

## Related settings

Only the administration sees the settings. **Contact › Settings** opens the page Contact settings. Under **Notifications** you decide whether senders get a confirmation (**Send a confirmation to the sender**, off by default) and whether you hear about new requests (**Notify the operator about new requests**). The confirmation is a neutral text without the message, sent at most once per address and day. **Retention in days** is the number your privacy page names. Each part has its own **Save** button.

Under **Mail preview**, pick a **Template** (**Contact confirmation** or **Contact reply**) and a **Preview language**, then choose **Preview** to see what customers receive.

The following is set by the administration as well. Who receives new requests is set in the website owner details under Settings › Website, see [Settings](website.md). The challenge and spam words for every form are under **Settings › Form protection**. Sending, sender name and signatures belong to [E-mail](email.md). The administration switches the module on or off under **Modules**. While the module is off, the form is gone from the website and no reply can be sent. The administration can still find, export and delete requests, those in the trash too: the card of the module under **Modules** opens the list with **Personal data: access and erasure**. See [Personal data: access and deletion](personal-data.md).

Back to the [handbook contents](README.md).

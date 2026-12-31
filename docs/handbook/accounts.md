# Users

This chapter covers the staff accounts of your website: who may sign in to the admin and what each person may do there. It also covers your own profile, where you change your name, e-mail address, language and password. The administration finds the staff accounts under **Users** in the sidebar; everyone finds their own profile in the account menu at the top right under **My profile**. All tasks in this chapter are for the administration, with one exception: [Edit your own profile](#edit-your-own-profile) is for everyone.

Every account has one or more profiles, and you can combine them. The profiles decide what a person may do:

| Profile | What it allows |
|---|---|
| Administration | Everything: users, modules, all settings, the website owner details, the sender account, customers, sending newsletters, and all work of the other profiles. Choose it only on purpose. |
| Editorial | Pages, posts, categories and tags, media, legal texts, statistics, comments and newsletter campaigns. The menu structure stays with the administration. An editor can write and test a campaign; the administration sends it. |
| Contact service | Contact requests: read, reply, add notes and change the state of requests. |
| Customer | My account on the website. It never gives access to the admin. It is offered only while the Customers module is on. |

Every staff profile can also see in the e-mail outbox the state of the mails of its own area.

## Tasks

### Invite a staff member

1. Open **Users** and choose **Invite staff member**.
2. Enter the **E-mail address**. A **Display name (optional)** helps others recognise the person.
3. Pick the **Language** of the invitation mail and the admin, or leave **Default language of the site**.
4. Tick at least one profile under **Profiles**.
5. Choose **Send invitation**.

The person gets a mail with a link to choose a password. The link works for 48 hours. Until then the account shows **Pending**, and the card tells you when the invitation expires and whether the mail was sent.

If the address already belongs to a customer account, the dialog says **This address already has an account.** Choose **Assign staff profiles to this account** to give that person staff access. If you have filled in more than the address, you are first asked **Discard unsaved changes?**, because the invitation you began is not kept. **Keep editing** takes you back to it. **Discard changes** opens the profiles of the existing account; tick them there again and choose **Save profiles**. If you correct the address instead, the message and the button disappear.

### Send an invitation again or take it back

- When an invitation is about to expire or has expired, choose **Invite again**. A fresh link goes out.
- To cancel an open invitation, choose **Revoke invitation** and confirm. The link stops working at once. You can invite the person again later.

When the 48 hours are over, the account changes to **Invitation expired** by itself, also while you have the list open. The link in the mail no longer works. **Revoke invitation** disappears, because there is nothing left to take back; if you had just opened that question, it closes and a message tells you why. The account and its profiles stay. Choose **Invite again** to send a new link that is valid for another 48 hours.

### Change what someone may do

1. Choose **Change profiles** on the account.
2. Tick or untick the profiles.
3. Choose **Save profiles**.

If the person still has an open invitation, changing the profiles makes the link unusable. The dialog then offers **Invite again** so they get a new link with the new profiles.

If you untick **Customer**, the dialog first asks: **Take the profile Customer away from …?** With **Take profile Customer away** the person can no longer sign in as a customer on the website. The addresses and everything else kept of this person as a customer are erased for good. The staff account stays, with its name, its language and the sign-in to the admin. All profiles are saved as they are ticked at that moment: other changes in the list apply as well, and the person must sign in again. **Cancel** puts the tick back. While the Customers module is off, the profile Customer cannot be taken away: the dialog does not offer it, and the account keeps it.

### Sign someone out everywhere

Choose **End all sessions** on an active account and confirm. All signed-in devices of that account must sign in again. Status and profiles stay as they are.

### Deactivate or reactivate an account

1. Choose **Deactivate** on the account and confirm. The person is signed out everywhere and can no longer sign in. Open invitation and reset links stop working.
2. To let them back in, open the **Deactivated** tab, choose **Reactivate** and confirm. Profiles and password are kept. Tick **Notify … by e-mail** if the person should get a mail.

If the account was compromised, have the person set a new password with **Forgot your password?** on the sign-in page. An account that never had a password needs a new invitation instead.

### Work on several accounts at once

Tick the accounts, or use **Select all on this page**. Then choose **Deactivate selected**, **Reactivate selected** or **Move to trash** and confirm. If accounts were skipped, a line above the list says how many. **Show details** names each of them with the reason.

### Find an account

Type a name or address in **Search by name or e-mail**. Narrow the list with **Profiles**, sort with **Sort by** and **Order**, and switch between the tabs **All**, **Active**, **Invited**, **Deactivated** and **Trash**. On a phone, open **Filters** first.

### Edit your own profile

Needed first for a new e-mail address: the sender account shows **Connection verified** ([step 4 of the Quick start](quick-start.md#step-4-set-up-the-sending-of-e-mails)). The confirmation link is sent through it. With a profile other than Administration, ask the administration whether the connection is verified.

1. Open the account menu at the top right and choose **My profile**.
2. Change your **Name (optional)** or your **Language** with **Change**, then save with the button in the bar at the bottom.
3. To use a new e-mail address, choose **Change** next to it, enter the **New e-mail address** and your **Current password**, and choose **Send confirmation link**. Open the link in the new inbox within 48 hours. Your old address works until then. The link comes by e-mail: if none arrives, ask the administration to check the sender account (see [E-mail](email.md)).
4. To change your password, choose **Change password**, enter the **Current password** and a **New password**, and choose **Change password** again. Your other devices are signed out; you stay signed in here.
5. Under **Signed-in devices** you see where you are signed in. Choose **Sign out** for one device or **Sign out on all other devices**.

Staff can choose any of the seven languages of the admin under **Language**: German, English, French, Spanish, Italian, Dutch or Polish. This also works when your website is offered in fewer languages. The choice applies to the admin and to the mails you get yourself; the website does not change. With **Same as the website** you follow the main language of the website. Customers can only choose the languages of the website in their account.

## States and what they mean

If part of the sign-in page cannot load, check your connection and choose **Reload page**. This also applies if a notice cannot load after you submit a form. Save a copy of any unsent edits before reloading.

| State | Meaning |
|---|---|
| Pending | Invited, but no password chosen yet. |
| Invitation expired | The link no longer works. Choose **Invite again**. |
| Invitation revoked | Someone took the invitation back. |
| Invitation invalidated | The profiles changed after the invitation went out. Invite again. |
| Delivery failed | The invitation mail could not be sent. |
| Active | The person can sign in. |
| Deactivated | The person cannot sign in until the administration reactivates the account. |
| Trash | The account cannot sign in. Restoring it brings back its former state. |

The line **Invitation mail** shows how the mail is doing: **Waiting to be sent**, **Being sent**, **Sent**, **Delivery unknown**, **Could not be sent**, **Cancelled** or **Not requested**.

Normally an invitation mail leaves within a few minutes. If it has been waiting for more than 15 minutes, the card shows the warning **The invitation mail is still waiting**. The person has not received anything yet.

1. Open **E-mail › Settings** and check whether the sender account shows **Connection verified**. If it does not, set it up (see [E-mail](email.md)).
2. Wait a few minutes, go back to **Users** and reload the page. The waiting mail goes out by itself. Once **Invitation mail** shows **Sent**, the warning is gone.
3. If the mail is still waiting, ask technical support. The service that sends the mails may not be running.

The 48 hours count from the moment of the invitation. If they run out while the mail is waiting, choose **Invite again**.

## Mistakes and how to undo them

- An account landed in the trash by mistake. Open the **Trash** tab, choose **Restore** and confirm. The former state and profiles come back; old sessions and links stay invalid and no mail goes out. Contact requests that were assigned to the person stay unassigned.
- Wrong profiles are fixed the same way you set them: choose **Change profiles** again. If an invitation was still open, send a new one afterwards.
- Your own access can only be changed by somebody else in the administration.
- The administration must always keep one active account. Give a second account the profile Administration before you deactivate, trash or delete the last one.
- **Delete permanently** in the **Trash** tab cannot be undone. The account, its name, invitations and reset links are gone. Legal texts the person wrote stay and show "deleted user".
- A staff member who forgot their password chooses **Forgot your password?** on the sign-in page. The link in the mail works for 60 minutes.
- You have begun an invitation or changed profiles and go on before saving. The admin asks before you leave. While the dialog is saving, its fields are locked. If you leave before it has finished, a short message on the next page tells you how it ended.

## Related settings

- How long a remembered device stays signed in is the field **Days to stay signed in** under **Settings › Security**. See [Settings](website.md).
- Customer accounts have their own list. See [Customers](customers.md).
- Invitations go out through the sender account. See [E-mail](email.md).

Back to the [handbook contents](README.md).

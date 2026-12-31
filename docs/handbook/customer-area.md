# Customer area

Customers cannot be invited yet: the website has no pages for the customer area. These pages come with version 4.0.0.

Invitations, accounts and registrations. For sharing and permanent deletion, see [Customers](customers.md). All tasks in this chapter are for the administration: other profiles do not see the customers.

## Tasks

### Decide who may get an account

1. Open **Customers › Settings**.
2. Under **Customer registration**, pick one option. With **Open**, visitors register themselves and confirm their address, and you can still invite people. With **Invitation only**, which is the default, only people you invite get an account. **Closed** allows no new accounts; existing customers sign in as before.
3. Tick **Show the account icon in the website header** if visitors should see a sign-in icon in the header.
4. Choose **Save**.

Invitations need the customer pages. A company with several contacts cannot receive an invitation. Registration never links a visitor to a company.

### Invite a customer

Invite people only when the conditions in the previous section are met.

**Invite customer** is greyed out while **Customer registration** is set to **Closed**.

1. Open **Customers › Customers**.
2. For somebody new, choose **Invite customer** and fill in the fields. Choose the customer type and enter the e-mail address and language. Use the separate first and last name fields for the person you invite. For a customer without an account, choose **Invite to an account** in the menu **Actions** or on the customer's page.
3. Tick **Share these details with the customer** if the customer may see what you entered; the mail then greets the customer by name. Otherwise somebody new sees only the e-mail address and the language and fills in the rest. A customer you entered earlier sees what was already shared and what they entered; the tick adds the name, the company and the invited person's contact details. Share addresses and the company's own contact details on the customer's page with **Share with customer**.
4. Choose **Send invitation**. You may be asked for your own password first. When you invite a new customer, their page opens after you send the invitation.

The customer chooses a password through the link in the mail. The link is valid for 48 hours.

The customer's page shows the date under **Invitation sent** and, under **Invitation mail**, what became of the mail, for example **Sent** or **Could not be sent**.

In the **Actions** menu, **Invite again** sends a new link and cancels the previous one. The next invitation is possible after 15 minutes, or right away if the mail could not be sent. During the pause you see the time when you can send again. Until you send another invitation, the original link works for the rest of its 48 hours.

For an existing website customer with a pending invitation, open their customer page and choose **Invite again**.

Correct a wrong address on the customer’s page. This ends the old invitation without sending mail. Once invitations are available, you can send a new one immediately.

### Existing website accounts

The following account actions depend on your installation and permissions. Open an existing account in the same list. The holder manages their e-mail address and addresses on the website.

The detail page shows the address, language, status, when the account was created, whether it came **by registration** or was **Invited**, whether the address is confirmed and the last sign-in. Below that you see the customer's **Addresses**, marked **Read only**.

Deactivate or reactivate existing sign-in accounts individually on their account pages.

### Change a customer's name or language

1. Open the customer.
2. Change **Name (optional)** or **Language**.
3. Choose **Save changes**.

### Manage access in the customer area

**Deactivate** stops a customer from signing in and signs them out everywhere. Open links from invitations and password mails stop working; the customer's details are kept. After **Reactivate** the same password works again, but whoever had not chosen one yet needs a new invitation. Tick **Notify … by e-mail** to send a mail, at most one every 15 minutes; without the mail you can reactivate at any time.

**Move to trash** ends the same sessions and links. Neither restoring nor reactivating brings them back. For companies, deactivation affects the contact person’s account. Moving a company to the trash includes contacts, contact details and addresses.

To deactivate or reactivate many customers at once, use the selection bar. Customers the action does not fit, for example customers without an account, are skipped, and the result names them.

Once a customer has chosen a password, you can no longer change their e-mail address. They change it themselves in their account and confirm the new address.

Lost device? For existing website accounts, choose **Deactivate**, then **Reactivate** once safe. For active accounts in the new customer area, choose **End all sessions**. You may need your password. This signs the customer out everywhere, including **Stay signed in**, and invalidates password reset and address confirmation links. Request fresh links if needed. Password and details stay unchanged.

### Replace a wrong address that already has an account

Somebody else registered with a private customer's mistyped address, so you cannot correct it.

1. Note the name and the contact details of the person first: step 2 deletes them. Set **Type** to **Company**, enter a **Company name** and choose **Save changes**.
2. Choose **Remove contact person** and confirm. You need the right to delete customers; the person goes with account, name and contact details.
3. Choose **Add contact person**, enter the right address and the name and save.
4. Set **Type** to **Private customer**, save and confirm with **Continue as private customer**.

The addresses stay. Check them before you share again: the other person may have added some.

### See who registered and has not confirmed yet

This list exists only on a website with the customer area. Look here when somebody has registered and cannot sign in.

If staff have already entered the person’s email address on a customer record without an account, registering on the website sends no email. When invitations are available, open the customer’s page and choose **Invite to an account**.

1. Open **Customers › Customers** and choose **Registrations** at the top of the page.
2. Type the name or the e-mail address into the search.
3. Read the column **Confirmation link**: **Expires …** is the latest moment the link in the mail works. The link stops working earlier if **Customer registration** is no longer set to **Open**, a customer with this address is in the trash or the address already has an account. If the column says **No valid link**, the person registers again on the website and gets a new mail.

You do not have to do anything here. Whoever confirms becomes a customer and leaves the list. After 14 days without confirmation the entry is marked **Expired** and stays in the list until you delete it.

**Move to trash** in the menu **Actions** stops an address from registering again. This lasts until you choose **Restore** or **Delete permanently** in the **Trash** tab. **Restore** sends no mail: the person has to register again. Moving to the trash, restoring and deleting need the right to delete customers.

### When a customer closes their account

A customer can also close their own account on the website. You then find the customer in the **Trash** tab: all sessions have ended, open links no longer work and the addresses the customer can see are erased. Addresses you entered and did not share stay until permanent deletion. Name, e-mail address, contact details, newsletter subscription and comments stay. With **Restore** the customer signs in again with the old password, but the erased addresses do not come back. At a company only the contact person's account ends: the company stays in the list.

## States and what they mean

| State | Meaning |
|---|---|
| Pending | The account exists, but the person has not finished: they were invited, or they registered and have not confirmed their address yet. This is the badge of an existing website account; beside it the list says **Invited** or **Registered, not confirmed**. |
| Registered, not confirmed | The person registered on the website but never opened the confirmation link. |
| Active | The customer can sign in. |
| Deactivated | The customer cannot sign in until you reactivate the account. |
| Trash | The account cannot sign in. Restoring it brings back its previous state. |
| Also staff | The same address also has a staff account. Change its staff access under [Users](accounts.md); the profile Customer is taken away there too. |
| Invited | On a website with the customer area: the invitation has been sent, and the customer has not chosen a password yet. |

## Mistakes and how to undo them

- An invitation fails with **This address already has a customer account.** Choose **Open customer** to go to the existing account.
- An invitation fails because the address belongs to a staff account. The administration adds the profile Customer to that account under **Users** with **Change profiles**.
- An address in the trash cannot be invited again. Restore it from the **Trash** tab instead.

## Related settings

- Invitations and confirmations go out through the sender account. See [E-mail](email.md).

Back to the [handbook contents](README.md).

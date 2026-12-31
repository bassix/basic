# Customers

Customers is off by default. The administration switches it on under **Modules**: choose **Switch on** on the Customers card and confirm with **Switch on** in the dialog.

Keep private customers and companies in one list, with their addresses and contact details. Saving a customer sends no mail. Existing customers keep their sign-in and address book.

All tasks in this chapter are for the administration: other profiles do not see the customers.

## Tasks

### Add and look after customers without an account

A customer number is assigned when you save.

1. Choose **Add customer**.
2. Choose the **Type** first: **Private customer** or **Company**. For a private customer, give a last name or an e-mail address. For a company, enter its name.
3. Choose **Add customer**. The customer gets no account and no mail.
4. To change the details later, open the customer, change the fields and choose **Save changes**.
5. To remove a customer, choose **Move to trash**. In the **Trash** tab, choose **Restore** or **Delete permanently**.

To move several customers to the trash, select them in the list and use the selection bar.

### Companies and contact details

A company can start without a contact. Choose **Add contact person**, enter a last name or an e-mail address and optionally a **Function**. The first person is the main contact. To change this, open another person’s menu and choose **Make main contact**. This grants no extra rights. A company can have up to 50 contact persons. To make this a private customer, keep exactly one contact person.

Under **Contact details** you keep e-mail addresses and phone, mobile and fax numbers. Choose **Add contact detail**; at a company, **Contact for** says whose it is. Change or remove an entry in its menu. The company and all its contacts share a limit of 100 contact details. Choose the person to edit their details separately. For contacts with the same name, check the e-mail address or function before saving.

**Remove contact person** deletes what is kept about that person; the company stays. An address with this person as recipient loses the name. Before you confirm, the dialog lists every other entry that names the person. Change those yourself.

### Manage a customer's addresses

Under **Addresses**, the limit of 50 includes hidden addresses. New addresses take the country from **Website owner**, or else from the default language.

Choose **Add address**, fill in the fields and choose **Save address**. To change or remove one, use **Edit** or **Remove** on the address.

The first address is used for billing and for shipping. To use another one, choose **Use for billing** or **Use for shipping** on it. If you remove a default address, the oldest remaining address that the customer can see becomes the default, or the oldest one if they can see none.

### Share details with a customer

What staff enter, a name, the company, a contact detail or an address, stays hidden from the customer until staff share it. Such an address is marked **Not shared**. Choose **Share with customer**, tick what the customer should see and confirm. When staff change it later, it is hidden again. When staff add a contact person or correct their e-mail address, their name and personal contact details become hidden. Other active account holders keep their view of the company. If there are none, check the company details before sharing them again. If the customer changes the address in their account, only what you shared is hidden. Customers see shared details once they have an account.

### Look up a customer

1. Numbers start at 10001. Search for the number, a contact person, a street or a contact detail. To use a free number from another system, choose **Change customer number** and confirm. Enter up to 20 letters (A to Z), digits or hyphens. The previous number cannot be used again.
2. Sort with **Sort by** and **Order**, or click a sortable column. The customer number appears below the name. With the customer area, you can also sort by last sign-in below the account status. In phone numbers, the system saves slashes and dots as spaces.
3. The list and command palette find customers by telephone number: enter at least five digits. Spaces, separators and (0) are ignored. With at least seven national digits, a search starting with + or 00 also finds the full number saved without its country code. Language names follow your administration language. Cards omit the language if none is set.
4. Click the name to open the customer.

### Give a customer their data

Open the customer and choose **Export data**. The file includes all stored data, even details hidden from the customer. You can export five times per hour, including customers without accounts and those in the trash. The file of a company names every contact person. For one person alone, choose **Export data** in the row of that person. That file and the one of a private customer leave out entries created before staff entered or corrected the e-mail address, and the admin says so. When a person asks for their data, follow [Personal data: access and deletion](personal-data.md).

### See what else has the same address

Below the addresses, a customer's page can show the section **Also with this e-mail address**, grouped by the customer's e-mail addresses, also those under **Contact details**. A group lists the newsletter subscription with its state, contact requests, comments and other customers; **Customers with this address (2)** counts this customer too. The subscription, contact request and comment links open the records counted for that address. The address stays out of the browser URL. Counts above 99 appear as 99+.

The entries are matched by e-mail address when you open the page. Nothing is stored, moved or merged, and capital letters make no difference. Comments a customer wrote while signed in belong to the account and are not counted here, nor are entries in the trash.

The other way round, subscribers, contact requests and comments show the customer with the same address under **Customer**, unless the address is only under **Contact details**. Choose the name to open the customer.

You see a line only for an area you may read and while its module is on. A customer in the trash is not shown.

### Check customers after an import

After a move from an older website, ask whoever ran the import for the report. Look up customers again as saved links may no longer work. Check differences in names, languages and addresses. Addresses from an old personal account linked to a company stay hidden and do not become billing or shipping defaults.

### Delete a customer for good

Do this when a person asks you to erase their account. Deleting a company erases every contact person with it. For one of several, see [Personal data: access and deletion](personal-data.md).

1. Open the **Trash** tab.
2. Choose **Delete permanently** in the menu **Actions**, or select several and use the selection bar.
3. Confirm. You may be asked for your own password once more.

Comments stay on the website. Those the customer wrote while signed in lose the name and read "Former customer". To remove them too, search under **Comments** for the name, and for earlier names, before you delete the customer: a comment keeps the name it was written under. Those the person wrote without signing in belong to no account: search for the e-mail address. Move what you find to the trash and delete it there for good.

### Switch the customer area on or off

The customer area is not part of a default installation. Technical support has to include it first; **Modules** then shows the card **Customer area** with a switch. Customers must be on, or the switch stays greyed out.

Switching off ends the sign-in to the area and deletes nothing; the accounts work again once it is on. Switching off Customers switches off the customer area too. **Delete data…** on the card deletes only the registrations nobody has confirmed, those in the trash too, and appears only when there are any. The accounts stay: an account goes only when you delete its customer for good. After Customers has been switched on again, the customer area stays off until you switch it on here.

## States and what they mean

| State | Meaning |
|---|---|
| No account | The customer is known but has no sign-in, for example after an order by phone. |

Without the customer area, **Existing customer** identifies customers who already have a website account. Invitation, confirmation and last sign-in details are hidden.

On a website without the customer area, registrations that nobody confirms move to the trash on their own after 14 days. Nothing is deleted.

## Mistakes and how to undo them

- **Reload** gets focus when it replaces the action.
- An account went to the trash by mistake. Open the **Trash** tab and choose **Restore**. The former state and profiles come back. Old sessions and links stay invalid, and no mail is sent.
- **Delete permanently** cannot be undone. Name, links, sessions and devices are gone.
- Adding a customer fails with **This address already belongs to a customer.** Choose **Open customer** to go to the existing customer. If that customer is in the trash, restore them from the **Trash** tab.
- Unsaved changes? The admin asks before you leave or reload the customer. In **Add customer** and **Invite customer**, Escape, X and **Cancel** also ask.
- While a form is being saved, its fields are locked. If you leave while a customer is being added or invited or while an action such as **Move to trash** is running, a short message on the next page tells you how it ended.

When the administration switches the module off, the customer pages and the sign-in on the website disappear. No account is deleted. Reading, export and erasure stay available in the admin; everything else waits until the module is on again. While it is off, the page of a customer hides the contact details, the addresses and the contact persons, and a customer in the trash cannot be restored.

## Related settings

- [Customer area](customer-area.md). Invitations, accounts and registrations.

Back to the [handbook contents](README.md).

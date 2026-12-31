# Common tasks

Each task in this chapter answers one question from the daily work with a website. It begins with when you need it. It ends with what you see when it worked.

If you are new here, begin with the [Quick start](quick-start.md). What else an area can do is in its chapter. Every task names it at the end.

If your sidebar lacks an entry that a task names, its module is switched off or your profile does not include it. The administration switches a module on under **Modules** and changes profiles under **Users**. The headings mark the tasks that need the administration.

## Tasks

### Publish a new page with an image

When: your website needs another page, for example for your services.

Where: **Media**, then **Content › Pages**. Only the administration can put a page in a menu. Without a place in a menu, a published page has no address: with the profile **Editorial**, ask the administration for step 6.

1. Under **Media**, choose **Upload files**. Choose **Show details** on the image, fill in **Title** and **Alt text** and choose **Save**.
2. Under **Content › Pages**, choose **New** and then **Create page**.
3. Select the tab of your language. Fill in **Title** and **Short description**.
4. Pick **Text** as the **Block type** and choose **Add block**. Write your text in the field **Text**.
5. Pick **Image** as the **Block type** and choose **Add block**. Choose **Choose from the media library**, take your image with **Use image** and choose **Save**.
6. Choose **+ Place in structure…**. Pick the menu under **Menu area** and choose **Place**.
7. Choose **Publish** at the top and confirm with **Publish with 1 image**.

Result: the page has the status **Published**. It stands in the menu you picked and shows the text and the image.

More: steps 6 to 8 of the [Quick start](quick-start.md) explain every move. All blocks and fields are under [Create a page](content.md#create-a-page).

### Change a text on a published page

When: something on your website is no longer right, for example the opening hours or a price.

Where: **Content › Pages**. A post is under **Content › Posts**.

1. Enter a word from the title under **Search content** and choose **Search**. Choose the title in the list.
2. Select the tab of the language the text is in.
3. Change the text.
4. Choose **Save and publish**.

Result: the website shows the new text at once. Look with **View website**.

More: each language has its own text and is published on its own. **Language status** shows which ones are public. Repeat the change in the other languages of your website. The chapter [Content](content.md) describes pages and blocks.

### Change the menu (administration)

When: a menu entry should come earlier, have another name or leave the menu.

Where: **Content › Structure**. Only the administration can open this page.

1. Pick the menu under **Root**, for example the main navigation.
2. Order: open the menu with the three dots on the entry and choose **Move up** or **Move down**. The order is saved with that.
3. Name: choose **Edit** in the same menu. Select the tab of your language on the right, open **Name and URL**, change the **Label** and choose **Save**.
4. Hide: choose **Edit**. Open **Position in the structure**, untick **Visible** and choose **Save**.
5. Look under **Preview** at the saved menu.

Result: the menu of your website shows the new order and the new name. An entry appears there only while its page is published. A hidden entry is marked **Hidden** in the structure. Its page can still be reached at its address.

More: [Arrange the menu in Structure (administration)](content.md#arrange-the-menu-in-structure-administration).

### Write a post and publish it on a set day

When: you have news that should appear on a certain day.

Where: **Content › Posts**.

Needed first: a published Blog or News listing. A post appears on the website only in such a listing. If the section **Where does this appear?** reports that none exists, ask the administration to create one under **Content › Structure**.

1. Choose **New** and then **Create post**.
2. Select the tab of your language. Fill in **Title**, **Teaser** and **Body (Markdown)**.
3. Choose **Save**. If **Where does this appear?** then offers **Blog or News listing**, pick the listing for your post.
4. Enter the day and the time under **Publication date and time**. Choose **Save** again.
5. Choose **Schedule** at the top and confirm with **Schedule**.

Result: the post has the status **Scheduled**. **Where does this appear?** names the listing it will appear in. At the set time it stands in that listing on your website and the status changes to **Published**. If the section says that the post waits, the listing is not published yet: ask the administration to publish it.

More: if you leave the date and time as they are, the button reads **Publish** and the post appears at once. The rest is under [Schedule a post](blog.md#schedule-a-post).

### Offer a PDF for download

When: visitors should be able to download a file, for example a price list.

Where: **Media**, then a published page under **Content › Pages**.

1. Under **Media**, choose **Upload files** and pick your PDF.
2. Choose **Show details** on the document. Enter a name under **Title** that visitors may see. Choose **Save**.
3. Choose **Release document**.
4. Open the page and select the tab of your language.
5. Pick **Call to action** as the **Block type** and choose **Add block**. Fill in **Heading** and **Button label**.
6. Choose **Choose a document** and take your PDF with **Use document**.
7. Choose **Save and publish**.

Result: the document is marked **Released**. The page shows a button with your label. It opens the PDF.

More: for a link inside a text, choose **Copy link for texts** in the details of the document and paste it into the field **Text**. See [Link a document in a text](media.md#link-a-document-in-a-text).

### Take something off the website quickly

When: your website shows something that must not be there, for example a wrong price or an image you may not use.

Where: **Content › Pages** or **Content › Posts** for a text. **Media** for an image or a document.

1. Page or post: choose **Unpublish** in the row of the entry and confirm with **Unpublish**.
2. Image: choose **Show details** on the image, then **Revoke preview** and **Confirm revocation**. For a document, the button reads **Revoke release**.
3. Look with **View website** whether the content is gone.

Result: the page or post has the status **Draft**. Its address leads nowhere on the website, and the entry is missing in the menu. A revoked image is marked **Not released** and is missing on every page that uses it.

More: the text and the file stay in the admin. **Publish** puts the page or post back online, **Release preview** the image. You cannot get back what visitors have already downloaded. See [Take a post offline](blog.md#take-a-post-offline).

### Answer a contact request

When: a message has come in through the contact form of your website. The recipients of contact requests get an e-mail about it. In the sidebar, a number stands beside **Contact requests**.

Where: **Contact › Contact requests**. Besides the administration, the profile **Contact service** can answer.

Needed first: the sender account shows **Connection verified** ([step 4 of the Quick start](quick-start.md#step-4-set-up-the-sending-of-e-mails)). Your reply is sent through it.

1. Choose the subject of the request in the list.
2. Read the message. If several people work here, choose **Assign to me**.
3. Write in the field **Reply**. **Preview** shows the e-mail as it will arrive.
4. Choose **Send and mark as done**.

Result: the request is on the tab **Done**. Your reply goes to the address of the sender and is listed under **E-mail › Outbox**.

More: [Read and answer a request](contact.md#read-and-answer-a-request).

### Send a newsletter (administration)

When: you want to write to everyone who ordered your newsletter. Visitors order it with the form on the contact page of your website and confirm their address by e-mail. After that they are listed under **Newsletter › Subscribers** with the status **Confirmed**.

Where: **Newsletter › Campaigns**. Only the administration can send. With the profile **Editorial** you can write and test the campaign, steps 1 to 4.

Needed first: at least one subscriber has the status **Confirmed**. The sender account shows **Connection verified** ([step 4 of the Quick start](quick-start.md#step-4-set-up-the-sending-of-e-mails)), and **Internal recipients** holds an address for the test ([step 3](quick-start.md#step-3-enter-the-site-name-and-the-website-owner)).

1. Choose **New campaign**. Enter a name under **Campaign name**. Only you and your team see it.
2. Fill in **Subject** and **Message**. Each language has its own tab. The default language of the website always needs a text.
3. Choose **Save**.
4. Choose **Send test**, tick one of the addresses on offer and choose **Send test** again. Read the test in your mailbox.
5. Choose **Send or schedule**. Under **When**, pick **Now**. For a later time, pick **Later** and enter it under **Send on**.
6. Check **Recipients** and **Duration**. Confirm with **Send to … subscribers**.

Result: **Status** shows **Scheduled** with the time. With **Now**, sending starts within a minute. After that the campaign counts **Recipients**, **Waiting**, **Sent** and **Failed** there. When everything has gone out, the status reads **Sent**.

More: [Send or schedule a campaign (administration)](newsletter.md#send-or-schedule-a-campaign-administration).

### Change the address or the telephone number (administration)

When: you have moved or have a new telephone number.

Where: **Settings › Website**. Only the administration can open this page.

1. Go to the section **Website owner**.
2. Change the fields under **Address** or **Public contacts**.
3. Look at the **Preview**. It already shows the footer and the legal notice with the new details.
4. Choose **Save** at the end of the form.

Result: the footer, the legal notice and the contact page of your website show the new details at once. Legal texts that use placeholders take them over as well.

More: what you typed yourself into the text of a page does not change with it. See [Enter the website owner details](website.md#enter-the-website-owner-details).

### Record a customer (administration)

When: you want to keep the names, contact details and addresses of your customers in one place. The customer needs no account for this and gets no e-mail.

Where: **Customers**. Only the administration works with customers. The first time, it switches on the module **Customers** under **Modules** and confirms with **Switch on**.

1. Choose **Add customer**.
2. Pick the **Type**: **Private customer** or **Company**. A private customer needs only a last name or an e-mail address. For a company, fill in **Company name**.
3. Choose **Add customer**. The page of the customer opens.
4. For a company, choose **Add contact person**, enter the name and confirm with **Add contact person**.
5. Choose **Add contact detail**. Pick the **Kind of contact**, enter the detail and choose **Save**.
6. Choose **Add address**, fill in the fields and choose **Save address**.

Result: the customer has a **Customer number** and is listed with it under **Customers**.

More: [Add and look after customers without an account](customers.md#add-and-look-after-customers-without-an-account).

### Take a person's access away (administration)

When: someone no longer works for you and should not be able to sign in any more.

Where: **Users**. Only the administration can open this page.

Needed first: if only this person has the profile **Administration**, give it to another active account first. Nobody can deactivate their own account: someone else from the administration does that.

1. Find the account of the person in the list.
2. Choose **Deactivate** on the account and confirm with **Deactivate**.
3. If you no longer need the account, choose **Move to trash** afterwards.

Result: the account has the status **Deactivated**. The person is signed out on every device and cannot sign in. Open links from an invitation or for resetting the password no longer work.

More: **Reactivate** gives the access back. If the person knew the password of your e-mail account, change it at your provider and enter the new one under **E-mail › Settings**. See [Deactivate or reactivate an account](accounts.md#deactivate-or-reactivate-an-account).

## States and what they mean

You meet these states in the tasks.

| State | Where | Meaning |
| --- | --- | --- |
| **Draft** | **Pages**, **Posts** | The content can be seen in the admin only. |
| **Scheduled** | **Posts** | The post appears at the set time. |
| **Published** | **Pages**, **Posts** | Visitors see the content. |
| **Hidden** | **Structure** | The entry is missing in the menu. The page can be reached at its address. |
| **Not released** | **Media** | The website does not show the file. |
| **Released** | **Media** | Visitors see the image or download the document. |
| **Done** | **Contact requests** | The request is answered or closed. |
| **Confirmed** | **Subscribers** | The person confirmed their address and gets the newsletter. |
| **Deactivated** | **Users** | The account still exists. The person cannot sign in. |

## Mistakes and how to undo them

- Published too early? **Unpublish** takes the page or post off the website. The text stays as a draft.
- Wrong day? **Cancel schedule** turns the scheduled post into a draft again.
- Hid a menu entry by mistake? Tick **Visible** under **Position in the structure** again and save.
- Released the wrong image? **Revoke preview** takes it off the website.
- Deactivated the wrong account? **Reactivate** gives the access back.
- Cannot be undone: a newsletter and a reply that were sent are on their way. **Delete permanently** removes data for good.

## Related settings

These tasks come up less often. They are in the chapters of their area.

- Change the legal notice or the privacy policy: [Edit and publish a legal text](website.md#edit-and-publish-a-legal-text).
- See whether an e-mail went out: [Check whether a mail went out](email.md#check-whether-a-mail-went-out).
- Change your password or your language: [Edit your own profile](accounts.md#edit-your-own-profile).
- Invite a colleague: step 10 of the [Quick start](quick-start.md). Only the administration can do this.
- A person asks what you have stored about them, or wants it deleted: [Personal data: access and deletion](personal-data.md). Only the administration can do this.
- Switch a module on or off: [Modules](README.md#modules). Only the administration can do this.

# Quick start

This guide takes you from the first sign-in to your first published page. It is written for the person who sets up the website. For that you need an account with the profile **Administration**.

Work through the ten steps in order. Each step names its goal, the place in the admin, the result and the chapter with the details.

Three roles appear in the steps: the website owner, the administration and technical support. [Who does what](README.md#who-does-what) explains them. Steps 3, 4, 8 and 10 need the administration, and each of them says so.

Have these at hand:

- The address of the admin: the address of your website with `/admin/` at the end.
- Your access: an invitation by e-mail, or an e-mail address and a password from technical support.
- The details of the website owner for the footer and the legal notice: name, legal form, address, phone number and e-mail address.
- The access data of the mailbox your website sends from: server, port, username and password. Your e-mail provider has them.
- An image in JPEG, PNG or WebP format and the text for your first page.

## Tasks

### Step 1: Sign in

Goal: you are signed in, the admin is in your language and only you know your password.

Where: the sign-in page of the admin.

1. If you received an invitation by e-mail, open the link in it. On the page **Accept invitation**, enter a password under **New password** and choose **Set password**. The page **Sign in** opens.
2. Without an invitation, open the address of the admin to get to the page **Sign in**.
3. Fill in **E-mail address** and **Password** and choose **Sign in**.
4. If the admin is in another language, select your avatar at the top right, then **Language** and your language.
5. If someone else told you the password, change it now. Select your avatar and then **My profile**. Choose **Change password**, fill in **Current password** and **New password** and choose **Change password** again. You are still on the page **My profile** afterwards. Choose **Dashboard** in the sidebar.

Result: you see the page **Dashboard**.

The link in an invitation works for 48 hours. More: [Signing in](README.md#signing-in) and [Edit your own profile](accounts.md#edit-your-own-profile).

### Step 2: Look around

Goal: you know where to find the areas, the help and your website.

Where: **Dashboard**.

1. Look at the sidebar on the left. The upper part holds the areas for the daily work, such as **Content**, **Media** and **Contact**. Below the line are **E-mail**, **Users**, **Settings** and **Modules**.
2. Choose **Help** beside the page heading. The handbook opens at the chapter for the page you are on.
3. Choose **View website** in the top bar. Your public website opens in a new tab.
4. Select the search field **Search or jump to…** or press Ctrl K (⌘K on a Mac). The search finds admin pages, settings and content.

Result: you reach every area through the sidebar or the search.

More: [Find your way around the admin](help.md#find-your-way-around-the-admin).

### Step 3: Enter the site name and the website owner

Goal: the name of the website is right, the footer and the legal notice show the owner's details, and contact requests reach the right mailbox.

Where: **Settings › Website**. Only the administration can open this page.

1. In the section **Site**, enter the name under **Site name**. Check **Default language** and **Active languages**. Choose **Save** in this section. As long as you have changed nothing, **Save** cannot be chosen and there is nothing to save.
2. Scroll to **Website owner**. Fill in **Company**, **People and roles**, **Address** and **Public contacts**.
3. Under **Internal recipients**, enter one address each for **Recipients of contact requests** and **Recipients of system notices**. **Add address** adds further ones.
4. Under **Legal details**, fill in what applies to the owner, such as **Register number** or **VAT ID**.
5. Check the **Preview**. It shows the footer and the legal notice with what you entered.
6. Choose **Save** at the end of the form.

Result: the footer and the legal notice of the website show the details. Internal addresses never appear there.

More: [Enter the website owner details](website.md#enter-the-website-owner-details).

### Step 4: Set up the sending of e-mails

Goal: your website sends e-mails: invitations, replies to contact requests and notices.

Where: **E-mail › Settings**. Only the administration can open this page.

1. In the section **Sender account**, under **Account identity**, fill in **Account label** and **Sender name**. Recipients see the sender name.
2. Under **Outgoing mail (SMTP)**, enter the values of your e-mail provider: **Server host**, **Port**, **Connection security**, **Username** and **New password**.
3. Choose **Save** at the end of each section you changed.
4. Under **SMTP verification**, choose **Verify and activate SMTP**.
5. Under **Send a test message**, pick an address from step 3 in **Recipient email** and choose **Send test message**.
6. Open **E-mail › Outbox**. The test message is on the tab **Sent**.

Result: you see the message "SMTP verification succeeded and this account is now selected." The test message is in your mailbox.

If the section already says **Connection verified**, the account is set up. Then send only the test message. More: [Set up the sender account](email.md#set-up-the-sender-account).

### Step 5: Check the legal notice and the privacy policy

Goal: the legal texts of your website are right before visitors come.

Where: **Settings › Legal and privacy**.

1. Under **Legal texts**, look at the status of **Legal notice** and **Privacy policy** in each language. With **Starter text**, the website shows the text that came with it, filled with the details from step 3.
2. Choose a legal text in one language and read it.
3. Correct **Title** and **Text (Markdown)** if something is wrong. Then choose **Save draft** in any case, also when you left the text as it is. A text that came with the website is not a draft yet. Without a draft there is no preview, and **Publish** cannot be chosen.
4. Choose **Show preview** and check the draft.
5. Choose **Publish** and confirm with **Publish**.
6. Repeat this for every language of your website.

Result: under **Legal texts**, the legal notice and the privacy policy show **Published** with the date in every language of your website.

The texts that come with the website are templates. Have them checked by a lawyer before the website goes live. More: [Edit and publish a legal text](website.md#edit-and-publish-a-legal-text).

### Step 6: Upload an image and describe it

Goal: your image is in the media library and has a description.

Where: **Media**.

1. Choose **Upload files** or drag the file onto the drop area.
2. Wait until the list **Uploads** shows **Ready**.
3. Choose **Show details** on the image.
4. Pick the **Language**. Fill in **Title** and **Alt text**. The alt text says what the image shows. It is read out to people who cannot see the image.
5. Choose **Save**.

Result: the image is marked **Not released**. Visitors do not see it yet. You release it in step 8 together with the page.

More: [Upload files](media.md#upload-files) and [Describe an image](media.md#describe-an-image).

### Step 7: Write your first page

Goal: your page is saved with a text and an image.

Where: **Content › Pages**.

1. Choose **New**. In the dialog **Choose content type**, choose **Create page**.
2. Select the tab of the language you write in. Fill in **Title**, **Slug** and **Short description**.
3. Under **Blocks**, pick **Text** as the **Block type** and choose **Add block**. Write your text in the field **Text**.
4. Pick **Image** as the **Block type** and choose **Add block**. Choose **Choose from the media library** and take your image from step 6 with **Use image**.
5. Choose **Save**.
6. Check the blocks with **Preview**. **Back to editing** returns to the form.

Result: the page has the status **Draft**. Visitors do not see it yet.

More: [Create a page](content.md#create-a-page).

### Step 8: Place the page in the structure and publish it

Goal: the page has an address and is public.

Where: the open page under **Content › Pages**. Only the administration can place a page. Publishing is also open to the profile **Editorial**.

1. In the section **Where does this appear?**, choose **+ Place in structure…**.
2. Under **Menu area**, pick the menu the page belongs to, for example the main navigation. Set **Parent entry** and **Position**.
3. Check the **Address preview** and choose **Place**.
4. Choose **Publish** at the top of the page.
5. If the dialog names your image, choose **Publish with 1 image**. This releases the image. If it names none, choose **Confirm**.

Result: the page has the status **Published**. It stands in the menu you picked, and visitors reach it at the address from the address preview.

More: [Put a page in the menu (administration)](content.md#put-a-page-in-the-menu-administration) and [Publish a page](content.md#publish-a-page).

### Step 9: Check the website and the contact form

Goal: you have seen what visitors see. A request reaches you and your reply reaches the sender.

Where: **View website**, then **Contact › Contact requests**. Besides the administration, the profile **Contact service** can answer requests.

1. Choose **View website** in the top bar. Open your new page. Check the text, the image, the footer and the legal notice.
2. Open the contact form of your website. Send a test request with an e-mail address of your own.
3. Go back to the admin. In the sidebar, a number beside **Contact requests** counts the new requests. The recipients from step 3 also get an e-mail.
4. Open **Contact › Contact requests** and then the request. Write your answer in the field **Reply** and choose **Send and mark as done**.
5. Look in the mailbox of the address you used: the reply has arrived.

Result: page, contact form and e-mail work together.

More: [Read and answer a request](contact.md#read-and-answer-a-request).

### Step 10: Invite a colleague

Goal: a second person can sign in and take over their tasks.

Where: **Users**. Only the administration can open this page.

1. Choose **Invite staff member**.
2. Enter the **E-mail address**. Fill in **Display name (optional)** if you like.
3. Under **Language**, pick the language of the invitation and of the admin for this person.
4. Under **Profiles**, tick at least one profile. With **Editorial**, the person works on pages, posts and media. With **Contact service**, the person answers contact requests. With **Administration**, the person may do everything.
5. Choose **Send invitation**.

Result: the account is in the list with the status **Pending**. The person gets a link and sets a password with it within 48 hours.

More: [Invite a staff member](accounts.md#invite-a-staff-member).

## States and what they mean

You meet these states in the ten steps.

| State | Where | Meaning |
| --- | --- | --- |
| **Connection verified** | **E-mail › Settings** | The website reaches the server of your e-mail provider. |
| **Starter text** | **Legal texts** | The website shows the text that came with it. No text of your own is published yet. |
| **Not released** | **Media** | The image is protected. The website does not show it. |
| **Draft** | **Content › Pages** | The page is saved and not public. |
| **Not placed** | **Content › Pages** | The page has no place in the structure yet and therefore no address. |
| **Published** | **Content › Pages** | Visitors see the page. |
| **Pending** | **Users** | The person is invited and has not set a password yet. |

## Mistakes and how to undo them

- The link in your invitation has expired. Ask the person who invited you for a new invitation.
- An area of this guide is missing in the sidebar. Your account lacks the profile **Administration**, or the module is switched off under **Modules**.
- **Verify and activate SMTP** cannot be chosen. Save your changes first.
- **Recipient email** offers no address. Enter an address under **Internal recipients** in step 3.
- **+ Place in structure…** is missing on the page. Only the administration sees this action.
- The page is published and cannot be reached at any address. It has the status **Not placed**. Do the first three points of step 8.
- The image is missing on the website. Open it under **Media** with **Show details** and choose **Release preview**.
- You published too early. Choose **Unpublish** on the page. The page is a draft again.

## Related settings

After the ten steps you can go on like this:

- Colours and typeface of the website are set under **Settings › Design**. See [Set colours and typeface](website.md#set-colours-and-typeface).
- More pages, more languages of a page and the menu: see [Content](content.md).
- Posts with a date, categories and tags: see [Blog](blog.md).
- Subscribers and campaigns: see [Newsletter](newsletter.md).
- Which modules your website uses: see [Modules](README.md#modules).

The tasks of the daily work are in [Common tasks](use-cases.md). Back to the [handbook entry](README.md).

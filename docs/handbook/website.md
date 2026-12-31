# Settings

Settings cover the website as a whole: its name and languages, the website owner details, colours and typeface, legal texts, the cookie notice and spam protection for the forms. Modules keep their own settings, and this area links to them. You find this area in the sidebar under **Settings**.

The tasks in this chapter are for the administration, with one exception: [Edit and publish a legal text](#edit-and-publish-a-legal-text) is also open to staff with the profile Editorial. They see **Legal and privacy** with the legal texts alone. The terms, the template notice and the cookie notice on that page stay with the administration. If you can view a page but not change it, it says "You can view these settings but not change them."

## Tasks

### Find a setting

1. Open **Settings › All settings**.
2. Under **Platform**, choose a tile: **Website**, **Design**, **Legal and privacy**, **Form protection** or **Security**. Each tile shows a short summary of its current state.
3. For a module, use the table **Module settings** below the tiles and choose **Open** in its row.

You can also type the name of a field into the search field (Ctrl K, ⌘K on a Mac) and jump straight to it.

### Save a section

Settings pages are split into sections, and each section has its own **Save** and **Discard** buttons with a count of its unsaved changes. Saving one section leaves the others as they are.

### Change the site name and languages

1. Open **Settings › Website**.
2. In the section **Site**, edit **Site name**.
3. Pick the **Default language**.
4. Under **Active languages**, tick the languages you need for editing and communication. The default language always stays active. To switch it off, choose another default language first.
5. Choose **Save** in that section.

The languages of the public website are set when the website is built; a tick here does not add one. See [Active languages](website-languages.md).

The logo is set up with the website itself and cannot be changed here.

### Choose a default share image

This image appears when someone shares a page that has no image of its own.

1. Open **Settings › Website**.
2. Under **Default share image**, choose **Choose share image** and pick an image from the media library.
3. Choose **Save**.

The image has to be released to the public and at least 1200 × 630 pixels. If the admin refuses your image, ask technical support to prepare it for sharing. **Remove share image** clears the choice.

### Enter the website owner details

The website owner section feeds the footer, the legal notice and the internal mail recipients.

1. Open **Settings › Website** and scroll to **Website owner**.
2. Use the links under **Sections** to jump between **Company**, **People and roles**, **Address**, **Public contacts**, **Internal recipients**, **Mail transport**, **Legal details** and **Website development and agency**.
3. Fill in the fields. For more people, use **Add representative**. For more mail addresses, use **Add address**. **Same as owner** copies the owner's details into a role.
4. Check the **Preview**. It shows the footer and the legal notice with your unsaved details.
5. Choose **Save**.

Fields under **Internal recipients** and **Mail transport** are marked "Internal: never shown on the website." The recipients there get the contact requests, system notices and moderation notices.

Leave the sender, bounce and reply addresses blank to use the server settings. If the server has no bounce or reply address, the website uses the sender address for that field.

### Set colours and typeface

1. Open **Settings › Design**.
2. Under **Colours and typeface**, enter the **Primary colour**, **Secondary colour** and **Tertiary colour** as `#rrggbb`, or use the colour picker next to each field. Leave a field empty to use the theme colour.
3. Pick a **Typeface**: **Typeface of the project**, **System typeface** or **Serif typeface**.
4. Look at **Preview light** and **Preview dark**. Each colour shows its contrast and whether it passes AA (4.5:1).
5. Choose **Save**.

If a colour is too weak, the box "Contrast corrected automatically" lists what the website adjusts. If no correction is possible, the page says "These colours cannot reach the required contrast" and you need other colours.

### Edit and publish a legal text

1. Open **Settings › Legal and privacy**.
2. Under **Legal texts**, find the **Legal notice**, **Privacy policy** or **Terms and conditions** and choose a language.
3. Edit the **Title** and the **Text (Markdown)**. The title is the page heading, so the text must not start a line with `#`.
4. Use the **Placeholders** to insert the current owner details. Write each placeholder in double braces, exactly as listed.
5. Choose **Save draft**.
6. Choose **Show preview** to see the saved draft as the website will show it.
7. Choose **Publish** and confirm with **Publish**. The new text replaces the old one on the website at once.

A comment is a remark in the text that visitors do not see. It begins with `<!--` and ends with `-->`. If the end is missing, the website shows all comments of this text and a warning appears above the preview. In that case, add `-->` at the end of the comment, save the draft and check the preview again before you publish.

Each language is a separate text. Repeat the steps for every language your website offers.

### Show the terms and the template notice

1. Open **Settings › Legal and privacy**.
2. Under **Legal pages**, tick **Show terms and conditions**. This works only once a terms text exists in the default language.
3. Tick or untick **Show the template notice on the legal pages**.
4. Choose **Save**.

### Switch on the cookie notice

1. Open **Settings › Legal and privacy**.
2. In the section **Cookie notice**, switch on **Show cookie notice**.
3. Optionally enter your own text per language, up to 400 characters. Empty fields use the standard text.
4. Choose **Save**.

The notice links to the privacy policy and loads external videos only after a visitor agrees. If your privacy policy is your own text, adapt it to describe the notice and the videos.

### Protect the forms against spam

1. Open **Settings › Form protection**.
2. Under **Spam protection**, set the **Challenge** to **Off**, **On the contact form** or **On all forms**.
3. Under **Spam words**, type a word into **New spam word** and choose **Add**. Requests that contain one of these words go to spam. To take a word off the list, use the remove button on the word.
4. Choose **Save** in that section.
5. Under **Budgets**, set **Accepted requests per hour** and **Waiting mails at most** as whole numbers, then choose **Save**.

The limit **Sent mails per hour** is under **E-mail › Settings**, see [E-mail](email.md).

### Set how long staff stay signed in

1. Open **Settings › Security**.
2. Under **Stay signed in**, enter the **Days to stay signed in** (1 to 365, default 14).
3. Choose **Save**.

Below, **Signed-in devices** lists the devices of your own account. **Sign out** ends one of them, and **Sign out on all other devices** ends all but this one.

## States and what they mean

Each legal text shows one of three badges per language:

- **Starter text**: nothing published yet; the website shows the text that came with the starter.
- **Draft waiting**: a saved draft is not published yet.
- **Published**: the website shows your text.

On the **All settings** page, a badge such as "1 to review" on **Legal and privacy** means a draft can no longer be published, because a newer version went live after the draft was started.

In the **Module settings** table, a module is **On**, **Off** or **Always on**. For a module that is off, the row says "Switch the module on to change its settings." and links to **Modules**.

## Mistakes and how to undo them

- You published a legal text too early. Open it again, correct it, save the draft and publish once more.
- The editor says "This draft can no longer be published". Someone published a newer version in the meantime. Choose **Continue as a new draft**, compare it with the live text and carry over what you need.
- The editor says "Someone else changed this text". Nothing was saved. Copy your text, choose **Reload current text** and add your changes again.
- A save ended with "The save outcome is unknown." Your edits are still on the page. Choose **Retry save**, or **Reload saved details** to check what was stored. Reloading replaces your draft.
- You switched off a language by mistake. Tick it again under **Active languages** and save.
- Real requests land in spam. Remove the matching word under **Spam words**, then release the request under **Contact requests** (see [Contact](contact.md)).

## Related settings

The module settings live with each module: [Contact](contact.md) for the contact form, [E-mail](email.md), [Newsletter](newsletter.md), [Blog](blog.md), [Comments](comments.md), [Customers](customers.md) and [Statistics](statistics.md). Only the administration switches modules on and off under **Modules**. Staff accounts are under [Users](accounts.md).

Back to the [handbook contents](README.md).

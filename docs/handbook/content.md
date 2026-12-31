# Content

In Content you write the pages of your website, publish them and place them in the menus. A page has its text in every language you use, and the **Structure** decides where it appears in the header or footer menu and which address it gets. Posts live in the same area; they have their own chapter, [Blog](blog.md).

You find it in the sidebar under **Content**: **Pages**, **Posts**, **Structure** and **Settings**. Only the administration sees the settings.

Editors and the administration may write, publish and move pages to the trash. Only the administration works in **Structure** and places pages in a menu.

## Tasks

### Find a page

1. Open **Content › Pages**.
2. Type a word into **Search content** and choose **Search**. The search looks at title, slug, teaser and text in all languages.
3. Narrow the list with **Status** and **Translation language**. Choose **Expired** to find pages whose visibility period has ended. Tick **Without placement** to see pages that have no menu entry yet. On a phone, open **Filters** first.
4. Select the title to open the page. **Clear filters** brings back all pages. While there is no page yet, the list offers **New**.

In version 4, you can search for part of the slug in Pages and in the trash. Capitalization does not matter.

If you open the trash, set a filter or turn the page before you search, the word you typed stays in the field. **Clear filters** empties the field as well.

The **Languages** column shows a chip per language. Select a chip to filter the list by that language.

### Create a page

1. In **Content › Pages**, choose **New**.
2. In **Choose content type**, choose **Create page**.
3. Pick the language tab and fill in **Title**, **Slug** and **Short description**.
4. Under **Blocks**, choose a **Block type** and **Add block**. Repeat for every part of the page: text, image, gallery, quote, call to action or video.
5. Choose **Save**. The page is now a draft and not public.
6. Switch to the next language tab and write its text. Languages you leave empty stay unpublished.

Each block has **Move up**, **Move down** and **Remove**. Under **Hide in** you tick the languages in which a block should not appear. **Preview** shows the blocks as the website will show them; **Back to editing** returns to the form.

Text, galleries, text with image and some blocks of your project also have a **Width**. Leave it at **Normal** for reading. **Wide** lets pictures and cards use as much room as the picture at the top of the page. Give the text with their heading the same width, so both start at the same edge.

Fixed texts such as button labels come from the website, not from your blocks. If your website has no texts of its own for a language, the preview and the website show the built-in text in that language or, where there is none, the website's text in the default language.

The editor shows the saved visibility period and warns if the image is in the trash or cannot load.

In version 4, choose **New page** and select **Copy of an existing page** under **Type**. Search for the page and select it, or choose **Duplicate** from its row menu. **Duplicate** selects the original parent if you can place a page there. Check which contents stay shared, choose a menu, parent and position, then choose **Create and edit**.

In version 4, a copy starts as an unpublished draft with its own address. It keeps the translations, search texts and pictures. Check the addresses and set a new publication date if needed. Changes to content used only on the original page stay in the copy. Changes to shared content affect every page that uses it. Each title ends in (copy). The preview shows the address derived from the title, with a number if needed. The menu follows the published title unless you set a label.

### Put a page in the menu (administration)

A page needs a place in the Structure before visitors can reach it. Save the page first.

1. Open the page. On the right, **Where does this appear?** lists its places.
2. Choose **+ Place in structure…**.
3. Choose the **Menu area**, for example Header or Footer, the **Parent entry** and the **Position**.
4. Check the **Address preview** and choose **Place**.

**Open the structure** takes you to the full menu tree.

### Publish a page

1. Open the page and save your last changes.
2. Choose **Publish** at the top. If the page uses images that are not released yet, the dialog lists them, and **Publish with 1 image** releases them together with the page. If an image is marked **Alt text missing**, nothing is published until it has one: choose **Add alt text**, describe the image and save, then publish.
3. Confirm. The page is public in every language that has a text.

You can also publish straight from the list: the button next to the status badge reads **Publish**, **Unpublish** or **Cancel schedule**, depending on the state.

The **Language status** section of a saved page lists each language with its state, from **Not started** to **Published**. You can publish one language at a time there with **Publish**, **Schedule** or **Unpublish**. Once you do, the **Publish** button at the top disappears and the editor offers **Save and publish**, which updates the website, and **Save as draft**, which keeps your changes private.

If a scheduled page shows **Not published on time**, the service for scheduled jobs on the server is probably not running. The badge appears five minutes after the planned time. Publish the page by hand if it is urgent, and tell the administration.

### Publish several drafts

1. In the v4 Pages or Posts list, select the drafts and choose **Publish**.
2. Check the language. The dialog uses the language filter or the default language of the website. Change it here if needed. Other languages stay as they are.
3. Review any images listed. Confirm only if they may become public. The dialog names any other live pages that will change with the shared content. It also shows any future publication dates.
4. Check the published count. If a draft could not be published, the result gives its title and the reason. Correct those entries and select only those drafts again.

### Change a page that is already public

1. Open the page and edit the text.
2. Choose **Save and publish** to update the website at once. Where the editor also offers **Save as draft**, it keeps the change private for now.
3. While such a draft waits, the editor shows **Unpublished changes** and the languages concerned. When everything is live, it shows **Website up to date**.

To remove a published or scheduled language, save first, then choose **Unpublish** or **Cancel schedule** under Language status. Clear the title and save again.

### Arrange the menu in Structure (administration)

1. Open **Content › Structure**. Pick the menu under **Root**, for example the header.
2. Choose **Add entry** for a new entry, or select an entry and choose **Edit**.
3. Under **Name and URL**, choose the **Page type**: **Page**, **Blog / News listing**, **Link** or **Group**. Enter the **Label** for each language.
4. Under **Position in the structure**, choose the **Parent entry** and tick **Visible** to show the entry in the menu.
5. For a new page entry, choose a **Content source**: **New content**, **Existing content**, **Independent copy** or **Shared content**.
6. Choose **Save**.

Beside a block or menu address, select **Choose a document**, then **Use document**. Save before release if needed. Warnings name unavailable documents. Links follow renames. Only public documents show links and menu entries. Keep existing links to trashed documents or restore them before adding new links.

In version 4 of the content model, choose **Link** and **Existing Page** to show the same page in another menu or the footer. Leave the label blank to use the page title in that language. The link follows address changes and appears only in published languages. A link to a page in the trash stays in Structure and is hidden on the website.

To link to a category in version 4, choose **Link** and **Blog category**, then select the **Destination**. Leave the label empty to use the translated category name. The link follows address changes and disappears when the category has no public archive. You can save the link before publication. It appears when the category has a public post in that language.

In version 4, hiding an entry also hides its children from Group overviews and skips them when the Group opens the first page. Published pages remain available at their own addresses. A listing still shows its posts. Old Group addresses and listing feeds lead to the new address while the destination is public and nobody else uses the old address.

Publication keeps up to ten snapshots per language for each page and content item. The scheduler removes discarded snapshots older than 30 days. It always keeps versions needed by a draft, a scheduled publication or a public page. The security log records publication changes and refused schedules without the text.

To change the order, drag an entry or use **Move up** and **Move down** in its actions menu. The **Preview** next to the tree shows the saved menu in the language you choose.

In the listing settings, tick posts to add them and untick them to remove them. Save the selection. The website shows the posts newest first. A root that holds pages cannot be cleared. The selection stays saved. If the posts do not load, choose **Try again**. You can save other changes without changing the selection.

### Move a page to the trash

1. In the list or in the editor, choose **Move to trash**.
2. Confirm. The page goes offline at once.

In version 4, if someone publishes any language after you open the confirmation, the page stays online. Review the page again before removing it. Other selected pages can still move to the trash.

## States and what they mean

| What you see | Meaning |
|---|---|
| **Draft** | Saved, but not on the website. |
| **Scheduled** | Goes live shortly after the planned time. If it does not, it also shows **Not published on time**. |
| **Published** | Public on the website. |
| **Expired** | Its visibility period is over, so the website no longer shows it. |
| **Trash** | Offline. It can be restored. |
| **Not placed** | Published, but without a place in a menu, so it has no address yet. |
| **Has an address** / **No address** | In Structure, whether a group has an address of its own. |
| **Link** | A menu entry that points to another page or website. |

**Hidden** next to a Structure entry means it exists but is not shown in the menu.

## Mistakes and how to undo them

- You moved a page to the trash by mistake. Set **Status** to **Trash**, then choose **Restore**. The page comes back as a draft, so publish it again. **Delete permanently** cannot be undone.
- You changed a page that other pages share. The note **This content is shared by 2 Pages. Editing or publishing affects all of them.** warns you before you save. To change one page only, choose **Independent copy** as the content source instead.
- You renamed the address of a published page. The dialog **Change published URLs?** asks first, and the old address then redirects to the new one.
- You deleted a menu entry. Its child entries move up one level and the page content stays in the list, so you can place it again with **+ Place in structure…**.
- Leaving a page with unsaved changes, and a save refused during a backup: [Save or leave a form](help.md#save-or-leave-a-form).
- **Someone else changed this text** means another person saved in the meantime. Copy your text, choose **Reload current text** and add your change again.

## Related settings

- Images and their release: [Media](media.md).
- Posts, categories and tags, and the listing view under **Content › Settings** (only the administration sees it): [Blog](blog.md).
- Site name and languages: [Settings](website.md).

Back to the [handbook contents](README.md).

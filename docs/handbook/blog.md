# Blog

The blog holds your posts: dated articles with a teaser, categories and tags, written in every language your website uses. Posts appear in the blog listing on the website, not in the page structure. You find posts in the sidebar under **Content › Posts** and the listing options under **Content › Settings**. Only the administration sees the settings.

Staff with the profile Administration or Editorial write, publish and delete posts. The Blog module is on by default. The administration can switch it off under **Modules**; the posts are kept while it is off. In v4, you cannot change or delete posts from an open tab until Blog is back on. If your website still uses the start page of the starter, its Blog tile opens the blog listing in the visitor's language. Without a published listing in that language, or while the module is off, the tile is not shown.

## Tasks

### Write a new post

In v4, open **Content › Posts**. The list and trash count only posts. Posts appear in order of publication, newest first. Undated drafts come last. You can search and filter by status, language, category and tag.

Choose **New post** here, on the dashboard or with Ctrl K (⌘K on a Mac). Choose a **Listing**. A single listing is already selected. If there are none, choose **Create listing**, save the listing and return to **Posts**. Choose **Create and edit**, enter a title and the text in the block editor, then save the draft.

In the v4 editor, open the search engine section for each language. You can set an SEO title of up to 200 characters and a meta description of up to 160 characters. Leave them empty to use the post title and short description. You can also ask search engines to skip indexing the post or following its links.

Markdown (v3)

1. Open **Content › Posts** and choose **New**.
2. In the dialog **Choose content type**, choose **Create post**.
3. Under **Post content**, pick the language tab and fill in **Title**, **Slug** and **Teaser**. The slug follows the title until you change it yourself.
4. Write the text in **Body (Markdown)**. Leave languages you do not need empty.
5. Under **Search engines** you decide what search results show. **Title for search engines** takes up to 200 characters; left empty, the title of the post is used. The site name is added by itself. **Description for search engines** takes up to 160 characters; left empty, the **Teaser** is used. **Keep this page out of search results** hides the post from search engines.
6. Choose **Save**. The post is now a draft and nobody outside the admin area can see it.

### Add images to the text

1. In **Body (Markdown)**, put the cursor where the image belongs.
2. Choose **Insert image**, pick an image from the media library and set the **Image options**: **Alternative text**, **Caption (optional)**, **Alignment** and **Image link (optional)**.
3. Choose **Insert**.
4. For several images in a row, choose **Insert gallery**, pick the images and choose **Insert** under **Gallery options**. **Move earlier** and **Move later** change the order. To change a gallery later, use its button, for example **Edit gallery 1 (3 images)**, and finish with **Save gallery**.
5. Choose **Preview** to see the text as it will look, and **Back to editing** to continue.

### Choose a teaser image

1. In the **Teaser image** box, choose **Choose image** and pick an image.
2. The badge shows whether the image is **Released** or **Not released**. An image that is not released yet is released when you publish the post.
3. To replace or drop it, use **Change image** or **Remove image**.

The teaser image is shown at the top of the post and on its card in overviews.

The editor shows the saved visibility period. If the teaser image is in the trash or cannot load, restore or replace it.

In either editor, switch to each language and fill in **Caption (optional)**. **Copy library caption** replaces the field with the library text for that language when available. Nothing is copied automatically. Check the text before publishing. Readers see it below the image on the post only, never on cards.

### Add categories and tags

1. Open **Categories** in the side panel and tick the categories that fit. You can pick up to 20.
2. Under **Tags**, type a tag into **Add a tag** and press Enter. Matching tags are suggested while you type; a new tag is created when you save.
3. Choose **Save**.

The article shows categories in its language beside the tags. A category links to its public page when one exists.

### Publish a post

In the block editor (v4), save the post and choose **Publish** for the language you want to release. You can leave **Publication date and time** empty. The first publication sets the date for all languages. Until a language is published, the automatic date follows the earliest remaining schedule. If you cancel the last schedule, the date clears. Publishing now sets the date to the time of publication. A date you enter yourself stays in place unless it matches a scheduled time exactly.

Markdown (v3)

Publishing or scheduling adds the post to a Blog or News listing. Open listings come first, with Blog preferred. Choose a listing under **Where does this appear?**. You can change it until the post first appears on the website. After that, moves require Structure. Each language keeps its address after its first publication. Its name follows the published title. The post waits until the listing is published. Ask the administration to create a Blog or News listing in Structure before publishing.

1. Save your changes first. **Publish** stays greyed out while there are unsaved changes.
2. Check **Publication date and time**. It is prefilled with the current time.
3. Choose **Publish** at the top and confirm with **Confirm**.
4. If the post uses images that are not released yet, a dialog lists them. Choose **Publish with 1 image** (or the number shown) to release them together with the post. If an image is marked **Alt text missing**, nothing is published until it has one: choose **Add alt text**, describe the image and save, then publish.

Publication applies to the whole post and all completed translations. From the list you can do the same with the **Publish** button next to the status badge.

### Schedule a post

1. Set **Publication date and time** to a later moment and choose **Save**.
2. Choose **Schedule** and confirm. The post stays off the website until that time.
3. To stop it, choose **Cancel schedule**. The post goes back to draft.

### If a scheduled post does not appear

A service on the server publishes scheduled posts. It checks every minute what is due, so a post is usually on the website within a minute of its time. If that service stands still, the post stays hidden.

Five minutes after the planned time, the list and the editor show **Not published on time** beside the state. In the editor, a warning under **Language status** names the planned time. Your text is saved and the schedule stays in place.

1. If it is urgent, open the post, choose **Publish** beside the language under **Language status** and confirm. The post is online at once.
2. Tell the administration. On the dashboard, **System status** shows whether the **Scheduled jobs** run. If it says **Not running**, or names a job under **Never ran**, **Overdue** or **Failed last time**, technical support has to look at the server.
3. When the service runs again, every post whose time has passed appears within a few minutes. If a post should no longer appear, choose **Cancel schedule** before that.

### Publish one language at a time

A saved post also shows **Language status**, one row per language with its own buttons such as **Start draft**, **Publish**, **Schedule** and **Unpublish**. Use it when one translation is ready before the others. Once you work this way, the editor offers **Save and publish** and **Save as draft** instead of a single save button.

### Show a post only for a while

1. Under **Visibility period**, choose **Set period**.
2. Fill in **Visible from**, **Visible until** or both. A field left empty means no limit on that side.
3. Save. Outside the period the website shows the post in no language. **Remove period** brings back **No time limit**.

### Take a post offline

1. Open the post and choose **Unpublish**, then confirm. The post leaves the website and becomes a draft again.
2. To remove it altogether, choose **Move to trash**. It goes offline at once and can be restored from the trash.

### Find posts

In v4, search for part of a slug in Posts or in the trash. Capitalization does not matter. The article shows the category path above its title when the archive is public. A parent listing and its feed include posts from sub-listings only while those listings are published and visible.

In v4, combine **Search content**, **Status** and **Language** with **Category** and **Tag**. Select both terms to see posts assigned to both. The post count beside a category or tag opens that filtered list. Remove a filter using its chip or choose **Clear filters**, which also empties the search field. Until then, text you have typed but not searched for stays there when you change the tab, a filter or the page. Select several posts to **Unpublish** them or **Move to trash**. On a phone, open **Filters** first.

To publish drafts together, select them and choose **Publish**. Check the language in the dialog. It starts with the language filter or the default language of the website. Review the named images before confirming. They become public with the selected language. Check the result for any skipped titles and the reasons.

Markdown (v3)

Use **Without placement** to find older published posts. Select them and choose **Show in the blog**.

Use **Search content** and the filters **Type**, **Status** and **Translation language** on **Content › Posts**. **Clear filters** removes them all and empties the search field; the list still shows posts only. Changing a filter or the page leaves your typed text in place. Tick several posts to **Publish**, **Unpublish** or **Move to trash** them together. On a phone, open **Filters** first.

### Manage categories

1. On **Content › Posts**, open **Manage** and choose **Blog categories**.
2. Choose **New category**, pick a **Parent category** or **Top level**, enter a **Name** in at least one language and choose **Save**.
3. Use the actions menu next to a category for **Rename / edit**, **Move up**, **Move down** or **Move to trash**.

### Manage tags

1. On **Content › Posts**, open **Manage** and choose **Blog tags**. **Manage tags** in the post editor leads there too.
2. Choose **New tag**, or use the actions menu of a tag for **Rename and translate** and **Move to trash**.
3. To combine two tags, choose **Merge into another tag**, pick the tag under **Merge into** and choose **Merge tags**. Posts move to the chosen tag and the old address redirects to it.

The tab **Unused (…)** lists the tags that no post uses, with their number in brackets.

## States and what they mean

| State | Meaning |
|---|---|
| Draft | Saved, but not on the website. |
| Scheduled | Waits for its publication time and appears shortly after it. |
| Not published on time | Stands beside the state when the time has passed and the post is still not on the website. See "If a scheduled post does not appear". |
| Published | Visible on the website. Saved changes show up there at once. |
| Expired | Its visibility period has ended, so the website no longer shows it. |
| Trash | Offline and read-only. Restore it to edit it again. |

In **Language status** each language has its own state: **Not started**, **Not planned**, **Draft**, **Scheduled** or **Published**. **Unpublished changes** means the language is public but your newest saved text is not.

## Mistakes and how to undo them

- If you published too early, choose **Unpublish**. The post becomes a draft and you can publish it again later.
- If you changed a published post by mistake, correct the text and save again. Saving a published post updates the website at once.
- If you moved a post to the trash, set **Status** to **Trash** in the list and choose **Restore**. The post comes back as a draft, so you need to publish it again.
- A category or tag in the trash can be restored from its **Trash** tab. Its assignments to posts are kept.
- **Delete permanently** cannot be undone, for posts, categories and tags alike. Neither can a tag merge.
- Leaving the editor with unsaved changes: [Save or leave a form](help.md#save-or-leave-a-form).

## Related settings

- **Content › Settings** sets the **Post listing** on the website to **Grid** or **List**. Only the administration can change it. Other profiles do not see this page.
- Images are released in [Media](media.md). Pages and the menu are explained in [Content](content.md).
- Comments under posts are an extra module, see [Comments](comments.md).
- The administration and editorial staff can write, publish and delete posts; see [Users](accounts.md).

Back to the [handbook contents](README.md).
